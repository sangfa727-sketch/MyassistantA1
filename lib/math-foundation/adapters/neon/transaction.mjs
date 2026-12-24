import { Pool } from "@neondatabase/serverless";

const TRANSIENT_CODES = new Set(["40001", "40P01"]);
const REQUIRED_RLS_TABLES = new Set([
  "fx_account_risk_state", "fx_risk_reservations", "fx_paper_positions",
  "fx_reservation_idempotency", "fx_reservation_audit"
]);
const DEFAULT_MAX_ATTEMPTS = 3;

function validateScope(scope) {
  if (!scope || typeof scope !== "object" ||
      typeof scope.tenantId !== "string" || !scope.tenantId.trim() ||
      typeof scope.accountId !== "string" || !scope.accountId.trim()) {
    throw new TypeError("A trusted tenantId and accountId are required.");
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function assertRuntimeSecurity(client) {
  const roleResult = await client.query(
    `SELECT r.rolsuper, r.rolbypassrls
     FROM pg_roles r WHERE r.rolname = current_user`
  );
  const role = roleResult.rows[0];
  if (!role || role.rolsuper === true || role.rolbypassrls === true) {
    throw new Error("FX runtime database role must not be superuser or BYPASSRLS.");
  }

  const rlsResult = await client.query(
    `SELECT c.relname AS table_name, c.relrowsecurity, c.relforcerowsecurity
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = ANY($1::text[])`,
    [[...REQUIRED_RLS_TABLES]]
  );
  const verified = new Set();
  for (const row of rlsResult.rows) {
    if (row.relrowsecurity !== true || row.relforcerowsecurity !== true) {
      throw new Error("FX persistence table is missing forced row-level security.");
    }
    verified.add(row.table_name);
  }
  if (verified.size !== REQUIRED_RLS_TABLES.size) {
    throw new Error("FX persistence schema is incomplete; all scoped RLS tables are required.");
  }

  // PostgreSQL combines permissive policies with OR. A second broad policy can
  // silently defeat an otherwise-correct tenant/account policy, so verify the
  // complete permissive policy set, not merely that one policy exists.
  const policyResult = await client.query(
    `SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
     FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = ANY($1::text[])`,
    [[...REQUIRED_RLS_TABLES]]
  );
  const expectedQual = "((tenant_id=current_setting('app.tenant_id',true))AND(account_id=current_setting('app.account_id',true)))";
  const normalizePolicySql = value => typeof value === "string"
    ? value.replace(/::text/g, "").replace(/\\s+/g, "")
    : "";
  const policiesByTable = new Map();
  for (const row of policyResult.rows) {
    const list = policiesByTable.get(row.tablename) ?? [];
    list.push(row);
    policiesByTable.set(row.tablename, list);
  }
  for (const tableName of REQUIRED_RLS_TABLES) {
    const policies = policiesByTable.get(tableName) ?? [];
    const permissive = policies.filter(row => String(row.permissive).toUpperCase() === "PERMISSIVE");
    const expectedName = tableName + "_scope_policy";
    const scopePolicy = permissive.find(row => row.policyname === expectedName);
    const roles = Array.isArray(scopePolicy?.roles)
      ? scopePolicy.roles.map(String).sort().join(",")
      : String(scopePolicy?.roles ?? "").replace(/[{}]/g, "").split(",").map(v => v.trim()).sort().join(",");
    if (permissive.length !== 1 || !scopePolicy ||
        roles !== "public" || scopePolicy.cmd !== "ALL" ||
        normalizePolicySql(scopePolicy.qual) !== expectedQual ||
        normalizePolicySql(scopePolicy.with_check) !== expectedQual) {
      throw new Error("FX persistence table has missing, broadened, or unexpected permissive tenant/account RLS policies: " + tableName + ".");
    }
  }
}

/**
 * Creates a server-only Neon adapter foundation.
 * FX_DATABASE_URL must belong to a least-privilege runtime role, not the DB owner.
 * Scope must come from authenticated server context, never request JSON.
 */
export function createNeonFxReservationAdapter({
  connectionString = process.env.FX_DATABASE_URL,
  max = 4,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  pool
} = {}) {
  if (!pool && (typeof connectionString !== "string" || !connectionString.startsWith("postgres"))) {
    throw new TypeError("FX_DATABASE_URL must be configured for the server runtime.");
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
    throw new RangeError("maxAttempts must be an integer from 1 through 5.");
  }
  const ownsPool = !pool;
  const clientPool = pool ?? new Pool({ connectionString, max });

  async function transactionRunner(scope, callback) {
    validateScope(scope);
    if (typeof callback !== "function") throw new TypeError("Transaction callback is required.");

    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const client = await clientPool.connect();
      let began = false;
      try {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        began = true;
        await assertRuntimeSecurity(client);
        await client.query(
          "SELECT set_config('app.tenant_id', $1, true), set_config('app.account_id', $2, true)",
          [scope.tenantId, scope.accountId]
        );
        await client.query(
          `INSERT INTO public.fx_account_risk_state (tenant_id, account_id)
           VALUES ($1, $2) ON CONFLICT (tenant_id, account_id) DO NOTHING`,
          [scope.tenantId, scope.accountId]
        );
        await client.query(
          `SELECT tenant_id FROM public.fx_account_risk_state
           WHERE tenant_id = $1 AND account_id = $2 FOR UPDATE`,
          [scope.tenantId, scope.accountId]
        );
        const result = await callback(client);
        await client.query("COMMIT");
        began = false;
        return result;
      } catch (error) {
        lastError = error;
        if (began) {
          try { await client.query("ROLLBACK"); } catch { /* preserve original failure */ }
          began = false;
        }
        if (!TRANSIENT_CODES.has(error?.code) || attempt === maxAttempts) throw error;
      } finally {
        client.release();
      }
      await delay(Math.min(25 * (2 ** (attempt - 1)), 200));
    }
    throw lastError;
  }

  return Object.freeze({
    transactionRunner,
    async close() {
      if (ownsPool) await clientPool.end();
    }
  });
}
