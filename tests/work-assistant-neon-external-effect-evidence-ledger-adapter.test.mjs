import test from "node:test";
import assert from "node:assert/strict";
import { appendAuthenticatedExternalEffectEvidence } from "../lib/work-assistant/external-effect-evidence-ledger-port.mjs";
import { createNeonExternalEffectEvidenceLedgerAdapter } from "../lib/work-assistant/adapters/neon/external-effect-evidence-ledger-adapter.mjs";

const now = "2026-12-30T12:00:00Z";
const observation = {
  version: 1, executionId: "exec-1", actorId: "actor-1", tenantId: "tenant-1",
  operationId: "provider-op-1", payloadDigest: "a".repeat(64),
  idempotencyKey: "tenant-1:exec-1", status: "not_started",
  sourceId: "provider-1", evidenceId: "evidence-1",
  observedAt: "2026-12-30T11:59:00Z", checkedAt: "2026-12-30T11:59:30Z"
};
const authentication = {
  algorithm: "Ed25519", sourceId: "provider-1", keyId: "key-1",
  payloadSha256: "b".repeat(64), verifiedAt: now
};
function command(overrides = {}) {
  const value = { ...observation, ...(overrides.observation || {}) };
  return {
    version: 1, observation: value,
    authentication: { ...authentication, ...(overrides.authentication || {}) },
    expected: {
      executionId: value.executionId, actorId: value.actorId, tenantId: value.tenantId,
      operationId: value.operationId, payloadDigest: value.payloadDigest,
      idempotencyKey: value.idempotencyKey
    },
    now
  };
}
const trustedScope = () => ({ actorId: "actor-1", tenantId: "tenant-1" });
const expectedPolicy = {
  policyname: "work_assistant_external_effect_evidence_tenant_scope",
  permissive: "PERMISSIVE", roles: ["public"], cmd: "ALL",
  qual: "(tenant_id = current_setting('app.tenant_id'::text, true))",
  with_check: "(tenant_id = current_setting('app.tenant_id'::text, true))"
};

function createFakePool({ conflict = false, existingMutation, broadPolicy = false, commitLoss = false, unsafeOwner = false, ownerMembership = false, badGrants = false, badExtraGrants = false, schemaCreate = false, missingTrigger = false } = {}) {
  const state = { queries: [], connects: 0, inserts: 0, commits: 0, rollbacks: 0, row: null, commitLoss };
  const pool = {
    async connect() {
      state.connects += 1;
      return {
        async query(sql, params = []) {
          const text = String(sql).replace(/\\s+/g, " ").trim();
          state.queries.push({ sql: text, params });
          if (text.startsWith("BEGIN")) return { rows: [], rowCount: 0 };
          if (text.includes("FROM pg_roles")) return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
          if (text.includes("FROM pg_class")) return { rows: [{
            relrowsecurity: true, relforcerowsecurity: true,
            table_owner: unsafeOwner ? "runtime_role" : "migration_owner", current_role: "runtime_role",
            owner_role_member: ownerMembership
          }], rowCount: 1 };
          if (text.includes("has_table_privilege")) return { rows: [{
            can_select:true, can_insert:true, can_update:false, can_delete:false, can_truncate:badGrants,
            can_reference:badExtraGrants, can_trigger:badExtraGrants, can_create_in_schema:schemaCreate
          }], rowCount:1 };
          if (text.includes("FROM pg_trigger")) return {
            rows: missingTrigger ? [] : [{ tgname:"work_assistant_external_effect_evidence_immutable", tgenabled:"O" }],
            rowCount: missingTrigger ? 0 : 1
          };
          if (text.includes("FROM pg_policies")) return {
            rows: broadPolicy ? [expectedPolicy, { ...expectedPolicy, policyname: "unsafe_broad_policy", qual: "true", with_check: "true" }] : [expectedPolicy],
            rowCount: broadPolicy ? 2 : 1
          };
          if (text.startsWith("SELECT set_config")) return { rows: [{ set_config: "tenant-1" }], rowCount: 1 };
          if (text.startsWith("INSERT INTO public.work_assistant_external_effect_evidence")) {
            state.inserts += 1;
            const p = params;
            const row = {
              tenant_id:p[0], evidence_key:p[1], execution_id:p[2], actor_id:p[3],
              operation_id:p[4], idempotency_key:p[5], payload_digest:p[6],
              evidence_id:p[7], source_id:p[8], status:p[9], observed_at:p[10],
              checked_at:p[11], authentication:{algorithm:p[12],sourceId:p[13],keyId:p[14],payloadSha256:p[15],verifiedAt:p[16]},
              observation:JSON.parse(p[17])
            };
            if (!conflict && !state.row) {
              state.row = row;
              return { rows: [row], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }
          if (text.startsWith("SELECT evidence_key")) {
            let row = state.row ? structuredClone(state.row) : null;
            if (row && existingMutation) row = existingMutation(row);
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
          }
          if (text === "COMMIT") {
            state.commits += 1;
            if (state.commitLoss) {
              state.commitLoss = false;
              throw Object.assign(new Error("commit response lost"), { code: "ECONNRESET" });
            }
            return { rows: [], rowCount: 0 };
          }
          if (text === "ROLLBACK") { state.rollbacks += 1; return { rows: [], rowCount: 0 }; }
          throw new Error("Unexpected SQL in fake pool: " + text);
        },
        release() {}
      };
    },
    async end() {}
  };
  return { pool, state };
}

function adapterFor(fake, resolveTrustedScope = trustedScope) {
  return createNeonExternalEffectEvidenceLedgerAdapter({ pool: fake.pool, resolveTrustedScope });
}

test("Neon adapter appends one authenticated evidence record under trusted tenant scope", async () => {
  const fake = createFakePool();
  const adapter = adapterFor(fake);
  try {
    const result = await appendAuthenticatedExternalEffectEvidence(adapter, command());
    assert.equal(result.status, "appended");
    assert.equal(result.record.tenantId, "tenant-1");
    assert.equal(result.record.authentication.keyId, "key-1");
    assert.equal(fake.state.connects, 1);
    assert.equal(fake.state.inserts, 1);
    assert.equal(fake.state.commits, 1);
    assert.ok(fake.state.queries.some(q => q.sql.startsWith("SELECT set_config('app.tenant_id'")));
  } finally { await adapter.close(); }
});

test("exact evidence replay returns duplicate from the persisted row", async () => {
  const seed = createFakePool();
  const seedAdapter = adapterFor(seed);
  const first = await appendAuthenticatedExternalEffectEvidence(seedAdapter, command());
  await seedAdapter.close();
  const fake = createFakePool({ conflict:true });
  fake.state.row = {
    tenant_id:first.record.tenantId, evidence_key:first.record.evidenceKey,
    execution_id:first.record.executionId, actor_id:first.record.actorId,
    operation_id:first.record.operationId, idempotency_key:first.record.idempotencyKey,
    payload_digest:first.record.payloadDigest, evidence_id:first.record.evidenceId,
    source_id:first.record.sourceId, status:first.record.status,
    observed_at:first.record.observedAt, checked_at:first.record.checkedAt,
    authentication:first.record.authentication, observation:first.record.observation
  };
  const adapter = adapterFor(fake);
  try {
    const result = await appendAuthenticatedExternalEffectEvidence(adapter, command());
    assert.equal(result.status, "duplicate");
    assert.equal(fake.state.inserts, 1);
    assert.equal(fake.state.commits, 1);
  } finally { await adapter.close(); }
});

test("same identity with altered persisted content is rejected without returning the record", async () => {
  const seed = createFakePool();
  const seedAdapter = adapterFor(seed);
  const first = await appendAuthenticatedExternalEffectEvidence(seedAdapter, command());
  await seedAdapter.close();
  const fake = createFakePool({ conflict:true, existingMutation:row => {
    row.authentication = { ...row.authentication, keyId:"tampered-key" };
    return row;
  }});
  fake.state.row = {
    tenant_id:first.record.tenantId, evidence_key:first.record.evidenceKey,
    execution_id:first.record.executionId, actor_id:first.record.actorId,
    operation_id:first.record.operationId, idempotency_key:first.record.idempotencyKey,
    payload_digest:first.record.payloadDigest, evidence_id:first.record.evidenceId,
    source_id:first.record.sourceId, status:first.record.status,
    observed_at:first.record.observedAt, checked_at:first.record.checkedAt,
    authentication:first.record.authentication, observation:first.record.observation
  };
  const adapter = adapterFor(fake);
  try {
    const result = await appendAuthenticatedExternalEffectEvidence(adapter, command());
    assert.equal(result.status, "replay_rejected");
    assert.equal(result.record, null);
  } finally { await adapter.close(); }
});

test("trusted actor or tenant mismatch fails before database access", async () => {
  const fake = createFakePool();
  const adapter = adapterFor(fake, async () => ({ actorId:"other-actor", tenantId:"tenant-1" }));
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /Authenticated actor/u);
    assert.equal(fake.state.connects, 0);
  } finally { await adapter.close(); }
});

test("broad additional permissive RLS policy fails closed before insert", async () => {
  const fake = createFakePool({ broadPolicy:true });
  const adapter = adapterFor(fake);
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /unexpected permissive RLS/u);
    assert.equal(fake.state.inserts, 0);
    assert.equal(fake.state.rollbacks, 1);
  } finally { await adapter.close(); }
});

test("ambiguous commit response is not retried; same identity can reconcile as duplicate", async () => {
  const fake = createFakePool({ commitLoss:true });
  const adapter = adapterFor(fake);
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /commit response lost/u);
    assert.equal(fake.state.connects, 1);
    assert.equal(fake.state.inserts, 1);
    assert.equal(fake.state.commits, 1);
    const replay = await appendAuthenticatedExternalEffectEvidence(adapter, command());
    assert.equal(replay.status, "duplicate");
    assert.equal(fake.state.connects, 2);
    assert.equal(fake.state.inserts, 2);
  } finally { await adapter.close(); }
});

test("adapter requires a trusted scope resolver and rejects unsafe runtime role", async () => {
  assert.throws(() => createNeonExternalEffectEvidenceLedgerAdapter({ pool:createFakePool().pool }), /resolveTrustedScope/u);
  const fake = createFakePool();
  const originalConnect = fake.pool.connect;
  fake.pool.connect = async () => {
    const client = await originalConnect();
    const originalQuery = client.query;
    client.query = async (sql, params) => {
      if (String(sql).includes("FROM pg_roles")) return { rows:[{rolsuper:false,rolbypassrls:true}], rowCount:1 };
      return originalQuery(sql, params);
    };
    return client;
  };
  const adapter = adapterFor(fake);
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /superuser or BYPASSRLS/u);
    assert.equal(fake.state.inserts, 0);
  } finally { await adapter.close(); }
});

test("runtime role must not own the ledger table", async () => {
  const fake = createFakePool({ unsafeOwner:true });
  const adapter = adapterFor(fake);
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /owned by the runtime role/u);
    assert.equal(fake.state.inserts, 0);
  } finally { await adapter.close(); }
});

test("runtime role cannot inherit table-owner membership", async () => {
  const fake = createFakePool({ ownerMembership:true });
  const adapter = adapterFor(fake);
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /owned by the runtime role/u);
    assert.equal(fake.state.inserts, 0);
  } finally { await adapter.close(); }
});

test("runtime role rejects REFERENCES, TRIGGER, and schema CREATE privileges", async () => {
  for (const options of [{ badExtraGrants:true }, { schemaCreate:true }]) {
    const fake = createFakePool(options);
    const adapter = adapterFor(fake);
    try {
      await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /SELECT\/INSERT only/u);
      assert.equal(fake.state.inserts, 0);
    } finally { await adapter.close(); }
  }
});

test("runtime role cannot mutate or truncate evidence records", async () => {
  const fake = createFakePool({ badGrants:true });
  const adapter = adapterFor(fake);
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /SELECT\/INSERT only/u);
    assert.equal(fake.state.inserts, 0);
  } finally { await adapter.close(); }
});

test("disabled or missing append-only trigger blocks the write", async () => {
  const fake = createFakePool({ missingTrigger:true });
  const adapter = adapterFor(fake);
  try {
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /append-only mutation trigger/u);
    assert.equal(fake.state.inserts, 0);
  } finally { await adapter.close(); }
});
