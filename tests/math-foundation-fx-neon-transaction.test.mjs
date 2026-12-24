import test from "node:test";
import assert from "node:assert/strict";
import { createNeonFxReservationAdapter } from "../lib/math-foundation/adapters/neon/transaction.mjs";

const TABLES = [
  "fx_account_risk_state", "fx_risk_reservations", "fx_paper_positions",
  "fx_reservation_idempotency", "fx_reservation_audit"
];
const SCOPE_QUAL = "((tenant_id = current_setting('app.tenant_id'::text, true)) AND (account_id = current_setting('app.account_id'::text, true)))";

function policyRows() {
  return TABLES.map(tablename => ({
    tablename,
    policyname: tablename + "_scope_policy",
    permissive: "PERMISSIVE",
    roles: ["public"],
    cmd: "ALL",
    qual: SCOPE_QUAL,
    with_check: SCOPE_QUAL
  }));
}

function mockPool(handler) {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql: String(sql).replace(/\\s+/g, " ").trim(), values });
      const handled = handler?.(sql, values, calls);
      if (handled !== undefined) return handled;
      const statement = String(sql);
      if (statement.includes("FROM pg_roles")) return { rows: [{ rolsuper: false, rolbypassrls: false }] };
      if (statement.includes("FROM pg_class")) return { rows: TABLES.map(table_name => ({
        table_name, relrowsecurity: true, relforcerowsecurity: true
      })) };
      if (statement.includes("FROM pg_policies")) return { rows: policyRows() };
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); }
  };
  return { calls, pool: { async connect() { return client; } } };
}

const scope = Object.freeze({
  tenantId: "tenant-a", accountId: "account-a",
  operation: "reserve", idempotencyKey: "request-0001",
  requestDigest: "a".repeat(64)
});

test("opens a serializable transaction, sets trusted scope, locks one account and commits", async () => {
  const mock = mockPool();
  const adapter = createNeonFxReservationAdapter({ pool: mock.pool });
  const result = await adapter.transactionRunner(scope, async tx => {
    assert.equal(typeof tx.query, "function");
    return { accepted: true };
  });
  assert.deepEqual(result, { accepted: true });
  assert.match(mock.calls[0].sql, /^BEGIN ISOLATION LEVEL SERIALIZABLE$/);
  assert.match(mock.calls[4].sql, /set_config\\('app\\.tenant_id'/);
  assert.match(mock.calls[5].sql, /INSERT INTO public\\.fx_account_risk_state/);
  assert.match(mock.calls[6].sql, /FOR UPDATE$/);
  assert.equal(mock.calls[7].sql, "COMMIT");
  assert.equal(mock.calls[8].sql, "RELEASE");
});

test("rolls back callback failures and preserves the original error", async () => {
  const mock = mockPool();
  const adapter = createNeonFxReservationAdapter({ pool: mock.pool });
  await assert.rejects(
    adapter.transactionRunner(scope, async () => { throw new Error("write failed"); }),
    /write failed/
  );
  assert.equal(mock.calls.at(-2).sql, "ROLLBACK");
  assert.equal(mock.calls.at(-1).sql, "RELEASE");
});

test("retries serialization failures with the same logical scope", async () => {
  let attempts = 0;
  const mock = mockPool(sql => {
    if (String(sql).startsWith("COMMIT") && attempts === 0) {
      attempts += 1;
      const error = new Error("serialization failure");
      error.code = "40001";
      throw error;
    }
    return undefined;
  });
  const adapter = createNeonFxReservationAdapter({ pool: mock.pool, maxAttempts: 2 });
  const result = await adapter.transactionRunner(scope, async () => {
    attempts += 0;
    return "committed";
  });
  assert.equal(result, "committed");
  assert.equal(mock.calls.filter(x => x.sql === "BEGIN ISOLATION LEVEL SERIALIZABLE").length, 2);
  assert.equal(mock.calls.filter(x => x.sql === "COMMIT").length, 2);
});

test("does not retry permanent errors", async () => {
  let connects = 0;
  const mock = mockPool(sql => {
    if (String(sql).startsWith("SELECT set_config")) {
      const error = new Error("permission denied");
      error.code = "42501";
      throw error;
    }
    return undefined;
  });
  const adapter = createNeonFxReservationAdapter({
    pool: { async connect() { connects += 1; return mock.pool.connect(); } }
  });
  await assert.rejects(adapter.transactionRunner(scope, async () => null), /permission denied/);
  assert.equal(connects, 1);
});

test("rejects a second permissive policy that could OR-bypass tenant isolation", async () => {
  const mock = mockPool(sql => {
    if (String(sql).includes("FROM pg_policies")) {
      return { rows: [
        ...policyRows(),
        {
          tablename: "fx_risk_reservations", policyname: "unexpected_allow_all",
          permissive: "PERMISSIVE", roles: ["public"], cmd: "ALL",
          qual: "true", with_check: "true"
        }
      ] };
    }
    return undefined;
  });
  const adapter = createNeonFxReservationAdapter({ pool: mock.pool });
  await assert.rejects(
    adapter.transactionRunner(scope, async () => null),
    /unexpected permissive tenant\/account RLS policies: fx_risk_reservations/
  );
  assert.equal(mock.calls.at(-2).sql, "ROLLBACK");
});

test("rejects a policy whose tenant/account predicate is incomplete", async () => {
  const mock = mockPool(sql => {
    if (String(sql).includes("FROM pg_policies")) {
      const rows = policyRows();
      rows[0] = { ...rows[0], qual: "tenant_id = current_setting('app.tenant_id', true)" };
      return { rows };
    }
    return undefined;
  });
  const adapter = createNeonFxReservationAdapter({ pool: mock.pool });
  await assert.rejects(
    adapter.transactionRunner(scope, async () => null),
    /unexpected permissive tenant\/account RLS policies: fx_account_risk_state/
  );
});

test("rejects missing or malformed connection configuration and retry limits", () => {
  assert.throws(() => createNeonFxReservationAdapter({ connectionString: "" }), /FX_DATABASE_URL/);
  assert.throws(() => createNeonFxReservationAdapter({ pool: {}, maxAttempts: 0 }), /maxAttempts/);
});
