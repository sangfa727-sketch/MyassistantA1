import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Pool } from "@neondatabase/serverless";

const REQUEST_KEYS = [
  "version", "evidenceKey", "tenantId", "executionId", "actorId", "operationId",
  "idempotencyKey", "payloadDigest", "evidenceId", "sourceId", "status",
  "observedAt", "checkedAt", "authentication", "observation"
];
const AUTH_KEYS = ["algorithm", "sourceId", "keyId", "payloadSha256", "verifiedAt"];
const TABLE = "work_assistant_external_effect_evidence";
const POLICY = "work_assistant_external_effect_evidence_tenant_scope";
const STATUSES = new Set(["not_started", "not_accepted", "accepted", "completed", "unknown"]);

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be a plain object");
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}

function timestamp(value, label) {
  if (typeof value !== "string" ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(Date.parse(value)).toISOString().slice(0, 19) + "Z" !== value) {
    throw new TypeError(label + " must be a valid UTC timestamp");
  }
}

function validateRequest(request) {
  plain(request, REQUEST_KEYS, "external-effect evidence request");
  plain(request.observation, [
    "version", "executionId", "actorId", "tenantId", "operationId", "payloadDigest",
    "idempotencyKey", "status", "sourceId", "evidenceId", "providerOperationId",
    "observedAt", "checkedAt", "maxAgeMs"
  ], "external-effect observation");
  plain(request.authentication, AUTH_KEYS, "authentication provenance");
  if (request.version !== 1 || request.observation.version !== 1 || !STATUSES.has(request.status) ||
      typeof request.tenantId !== "string" || !request.tenantId.trim() ||
      typeof request.executionId !== "string" || !request.executionId.trim() ||
      typeof request.actorId !== "string" || !request.actorId.trim() ||
      typeof request.operationId !== "string" || !request.operationId.trim() ||
      typeof request.idempotencyKey !== "string" || !request.idempotencyKey.trim() ||
      typeof request.evidenceId !== "string" || !request.evidenceId.trim() ||
      typeof request.sourceId !== "string" || !request.sourceId.trim() ||
      !/^[a-f0-9]{64}$/u.test(request.payloadDigest) ||
      !/^[a-f0-9]{64}$/u.test(request.evidenceKey)) {
    throw new TypeError("external-effect evidence request fields are invalid");
  }
  for (const key of ["executionId", "actorId", "tenantId", "operationId", "payloadDigest",
    "idempotencyKey", "status", "sourceId", "evidenceId", "observedAt", "checkedAt"]) {
    if (request.observation[key] !== request[key]) {
      throw new TypeError("external-effect observation does not match its indexed request fields");
    }
  }
  const auth = request.authentication;
  if (auth.algorithm !== "Ed25519" || auth.sourceId !== request.sourceId ||
      typeof auth.keyId !== "string" || !auth.keyId.trim() ||
      !/^[a-f0-9]{64}$/u.test(auth.payloadSha256)) {
    throw new TypeError("authentication provenance is invalid");
  }
  timestamp(request.observedAt, "observedAt");
  timestamp(request.checkedAt, "checkedAt");
  timestamp(auth.verifiedAt, "authentication.verifiedAt");
  if (Date.parse(request.checkedAt) < Date.parse(request.observedAt) ||
      Date.parse(auth.verifiedAt) < Date.parse(request.checkedAt)) {
    throw new TypeError("evidence timestamps are not in a valid order");
  }
  const expectedKey = createHash("sha256").update(JSON.stringify([
    request.tenantId, request.executionId, request.operationId, request.sourceId, request.evidenceId
  ]), "utf8").digest("hex");
  if (expectedKey !== request.evidenceKey) throw new TypeError("evidenceKey does not match its identity fields");
}

function validateTrustedScope(scope, request) {
  plain(scope, ["actorId", "tenantId"], "trusted authenticated scope");
  if (typeof scope.actorId !== "string" || !scope.actorId.trim() ||
      typeof scope.tenantId !== "string" || !scope.tenantId.trim() ||
      scope.actorId !== request.actorId || scope.tenantId !== request.tenantId) {
    throw new Error("Authenticated actor/tenant scope does not match the evidence request.");
  }
}

async function assertRuntimeSecurity(client) {
  const roleResult = await client.query(
    "SELECT r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user"
  );
  const role = roleResult.rows[0];
  if (!role || role.rolsuper === true || role.rolbypassrls === true) {
    throw new Error("Evidence ledger runtime role must not be superuser or BYPASSRLS.");
  }

  const tableResult = await client.query(
    `SELECT c.relrowsecurity, c.relforcerowsecurity,
       pg_get_userbyid(c.relowner) AS table_owner, current_user AS current_role,
       pg_has_role(current_user, c.relowner, 'MEMBER') AS owner_role_member
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = $1`,
    [TABLE]
  );
  if (tableResult.rows.length !== 1 ||
      tableResult.rows[0].relrowsecurity !== true ||
      tableResult.rows[0].relforcerowsecurity !== true ||
      (tableResult.rows[0].table_owner === tableResult.rows[0].current_role ||
       tableResult.rows[0].owner_role_member === true)) {
    throw new Error("Evidence ledger table is missing forced row-level security or is owned by the runtime role.");
  }

  const grantsResult = await client.query(
    `SELECT
       has_table_privilege(current_user, 'public.work_assistant_external_effect_evidence', 'SELECT') AS can_select,
       has_table_privilege(current_user, 'public.work_assistant_external_effect_evidence', 'INSERT') AS can_insert,
       has_table_privilege(current_user, 'public.work_assistant_external_effect_evidence', 'UPDATE') AS can_update,
       has_table_privilege(current_user, 'public.work_assistant_external_effect_evidence', 'DELETE') AS can_delete,
       has_table_privilege(current_user, 'public.work_assistant_external_effect_evidence', 'TRUNCATE') AS can_truncate,
       has_table_privilege(current_user, 'public.work_assistant_external_effect_evidence', 'REFERENCES') AS can_reference,
       has_table_privilege(current_user, 'public.work_assistant_external_effect_evidence', 'TRIGGER') AS can_trigger,
       has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_schema`
  );
  const grants = grantsResult.rows[0];
  if (!grants || grants.can_select !== true || grants.can_insert !== true ||
      grants.can_update !== false || grants.can_delete !== false || grants.can_truncate !== false ||
      grants.can_reference !== false || grants.can_trigger !== false || grants.can_create_in_schema !== false) {
    throw new Error("Evidence ledger runtime role must have SELECT/INSERT only, without mutation, REFERENCES, TRIGGER, or schema CREATE privileges.");
  }

  const triggerResult = await client.query(
    `SELECT tgname, tgenabled FROM pg_trigger
     WHERE tgrelid = 'public.work_assistant_external_effect_evidence'::regclass
       AND NOT tgisinternal AND tgname = 'work_assistant_external_effect_evidence_immutable'`
  );
  if (triggerResult.rows.length !== 1 || !["O", "A"].includes(triggerResult.rows[0].tgenabled)) {
    throw new Error("Evidence ledger append-only mutation trigger is missing or disabled.");
  }

  const policyResult = await client.query(
    "SELECT policyname, permissive, roles, cmd, qual, with_check FROM pg_policies WHERE schemaname='public' AND tablename=$1",
    [TABLE]
  );
  const policies = policyResult.rows;
  const permissive = policies.filter(row => String(row.permissive).toUpperCase() === "PERMISSIVE");
  const policy = permissive.find(row => row.policyname === POLICY);
  const roles = Array.isArray(policy?.roles)
    ? policy.roles.map(String).sort().join(",")
    : String(policy?.roles ?? "").replace(/[{}]/g, "").split(",").map(value => value.trim()).sort().join(",");
  const normalize = value => typeof value === "string"
    ? value.replace(/::text/g, "").replaceAll(" ", "").replaceAll(String.fromCharCode(10), "").replaceAll(String.fromCharCode(13), "").replaceAll(String.fromCharCode(9), "")
    : "";
  const expected = "(tenant_id=current_setting('app.tenant_id',true))";
  if (permissive.length !== 1 || !policy || roles !== "public" || policy.cmd !== "ALL" ||
      normalize(policy.qual) !== expected || normalize(policy.with_check) !== expected) {
    throw new Error("Evidence ledger table has missing, broadened, or unexpected permissive RLS policies.");
  }
}

function mapRecord(row) {
  return {
    version: 1,
    evidenceKey: row.evidence_key,
    tenantId: row.tenant_id,
    executionId: row.execution_id,
    actorId: row.actor_id,
    operationId: row.operation_id,
    idempotencyKey: row.idempotency_key,
    payloadDigest: row.payload_digest,
    evidenceId: row.evidence_id,
    sourceId: row.source_id,
    status: row.status,
    observedAt: row.observed_at,
    checkedAt: row.checked_at,
    authentication: row.authentication,
    observation: row.observation
  };
}

function sameEvidence(existing, request) {
  return existing.evidenceKey === request.evidenceKey &&
    existing.tenantId === request.tenantId &&
    existing.executionId === request.executionId &&
    existing.actorId === request.actorId &&
    existing.operationId === request.operationId &&
    existing.idempotencyKey === request.idempotencyKey &&
    existing.payloadDigest === request.payloadDigest &&
    existing.evidenceId === request.evidenceId &&
    existing.sourceId === request.sourceId &&
    existing.status === request.status &&
    existing.observedAt === request.observedAt &&
    existing.checkedAt === request.checkedAt &&
    isDeepStrictEqual(existing.authentication, request.authentication) &&
    isDeepStrictEqual(existing.observation, request.observation);
}

function result(status, request, record) {
  return Object.freeze({
    version: 1, status, evidenceKey: request.evidenceKey,
    tenantId: request.tenantId, executionId: request.executionId,
    operationId: request.operationId, evidenceId: request.evidenceId, record
  });
}

/**
 * Server-only Neon adapter for the append-only external-effect evidence ledger.
 * resolveTrustedScope must read the authenticated actor/tenant from trusted server context,
 * not from request JSON. The database role must be non-owner, non-superuser and non-BYPASSRLS.
 */
export function createNeonExternalEffectEvidenceLedgerAdapter({
  connectionString = process.env.A1_EXTERNAL_EFFECT_EVIDENCE_DATABASE_URL,
  pool,
  max = 4,
  resolveTrustedScope
} = {}) {
  if (typeof resolveTrustedScope !== "function") {
    throw new TypeError("Trusted resolveTrustedScope callback is required.");
  }
  if (!pool && (typeof connectionString !== "string" ||
      !(connectionString.startsWith("postgres://") || connectionString.startsWith("postgresql://")))) {
    throw new TypeError("A1_EXTERNAL_EFFECT_EVIDENCE_DATABASE_URL must be configured for the server runtime.");
  }
  if (!Number.isSafeInteger(max) || max < 1 || max > 20) {
    throw new RangeError("max must be an integer from 1 through 20.");
  }
  const ownsPool = !pool;
  const clientPool = pool ?? new Pool({ connectionString, max });

  async function appendExternalEffectEvidence(request) {
    validateRequest(request);
    const trustedScope = await resolveTrustedScope();
    validateTrustedScope(trustedScope, request);

    const client = await clientPool.connect();
    let began = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      await assertRuntimeSecurity(client);
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [trustedScope.tenantId]);

      const inserted = await client.query(
        `INSERT INTO public.${TABLE} (
          tenant_id, evidence_key, execution_id, actor_id, operation_id, idempotency_key,
          payload_digest, evidence_id, source_id, status, observed_at, checked_at,
          authentication_algorithm, authentication_source_id, authentication_key_id,
          authentication_payload_sha256, authentication_verified_at, observation, authentication
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,$12::timestamptz,
          $13,$14,$15,$16,$17::timestamptz,$18::jsonb,$19::jsonb
        )
        ON CONFLICT (tenant_id, evidence_key) DO NOTHING
        RETURNING evidence_key, tenant_id, execution_id, actor_id, operation_id, idempotency_key,
          payload_digest, evidence_id, source_id, status,
          to_char(observed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS observed_at,
          to_char(checked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS checked_at,
          observation, authentication`,
        [
          request.tenantId, request.evidenceKey, request.executionId, request.actorId,
          request.operationId, request.idempotencyKey, request.payloadDigest, request.evidenceId,
          request.sourceId, request.status, request.observedAt, request.checkedAt,
          request.authentication.algorithm, request.authentication.sourceId, request.authentication.keyId,
          request.authentication.payloadSha256, request.authentication.verifiedAt,
          JSON.stringify(request.observation), JSON.stringify(request.authentication)
        ]
      );

      if (inserted.rows.length === 1) {
        const record = mapRecord(inserted.rows[0]);
        await client.query("COMMIT");
        began = false;
        return result("appended", request, record);
      }

      const existing = await client.query(
        `SELECT evidence_key, tenant_id, execution_id, actor_id, operation_id, idempotency_key,
          payload_digest, evidence_id, source_id, status,
          to_char(observed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS observed_at,
          to_char(checked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS checked_at,
          observation, authentication
         FROM public.${TABLE}
         WHERE tenant_id=$1 AND evidence_key=$2
         FOR SHARE`,
        [trustedScope.tenantId, request.evidenceKey]
      );
      if (existing.rows.length !== 1) {
        throw new Error("Evidence identity conflict could not be reconciled from the durable ledger.");
      }
      const record = mapRecord(existing.rows[0]);
      const status = sameEvidence(record, request) ? "duplicate" : "replay_rejected";
      await client.query("COMMIT");
      began = false;
      return result(status, request, status === "duplicate" ? record : null);
    } catch (error) {
      if (began) {
        try { await client.query("ROLLBACK"); } catch { /* preserve original failure */ }
      }
      // Never retry: a lost COMMIT response is ambiguous and must be reconciled by
      // repeating the same evidence identity through the durable unique constraint.
      throw error;
    } finally {
      client.release();
    }
  }

  return Object.freeze({
    version: 1,
    appendExternalEffectEvidence,
    async close() {
      if (ownsPool) await clientPool.end();
    }
  });
}
