import { Pool } from "@neondatabase/serverless";

const TRANSIENT_CODES = new Set(["40001", "40P01"]);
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

/**
 * Creates a server-only Neon adapter foundation.
 * The caller must derive scope from authenticated server context, never request JSON.
 * Every command obtains the account row lock before touching reservation data.
 */
export function createNeonFxReservationAdapter({
  connectionString = process.env.DATABASE_URL,
  max = 4,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  pool
} = {}) {
  if (!pool && (typeof connectionString !== "string" || !connectionString.startsWith("postgres"))) {
    throw new TypeError("DATABASE_URL must be configured for the server runtime.");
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
