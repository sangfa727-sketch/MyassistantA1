import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import { createNeonFxReservationAdapter } from "../lib/math-foundation/adapters/neon/transaction.mjs";

// Opt-in only: point FX_DATABASE_URL at the disposable a1-fx-reservation-dev
// branch using a1_fx_runtime_dev. Never use a production/owner connection.
const connectionString = process.env.FX_DATABASE_URL;
const enabled = typeof connectionString === "string" && connectionString.startsWith("postgres");
const skip = enabled ? false : "FX_DATABASE_URL is not configured; Neon integration tests are opt-in.";

function makePool() {
  return new Pool({ connectionString, max: 1 });
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test("Neon integration: runtime role, forced RLS, and exact tenant policies pass preflight", { skip }, async () => {
  const pool = makePool();
  const adapter = createNeonFxReservationAdapter({ pool, maxAttempts: 1 });
  try {
    const result = await adapter.transactionRunner({
      tenantId: "integration-preflight-" + randomUUID(),
      accountId: "account-" + randomUUID(),
      operation: "reserve"
    }, async tx => {
      const role = await tx.query("SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user");
      assert.equal(role.rows[0]?.rolsuper, false);
      assert.equal(role.rows[0]?.rolbypassrls, false);
      return "preflight-ok";
    });
    assert.equal(result, "preflight-ok");
  } finally {
    await adapter.close();
    await pool.end();
  }
});

test("Neon integration: two independent clients serialize account-row initialization and both roll back cleanly", { skip, timeout: 30000 }, async () => {
  const tenantId = "integration-race-" + randomUUID();
  const accountId = "account-" + randomUUID();
  const scope = { tenantId, accountId, operation: "reserve" };
  const poolA = makePool();
  const poolB = makePool();
  const adapterA = createNeonFxReservationAdapter({ pool: poolA, maxAttempts: 1 });
  const adapterB = createNeonFxReservationAdapter({ pool: poolB, maxAttempts: 1 });
  let signalStarted;
  const started = new Promise(resolve => { signalStarted = resolve; });
  let releaseFirst;
  const release = new Promise(resolve => { releaseFirst = resolve; });
  const rollbackA = new Error("intentional integration rollback A");
  const rollbackB = new Error("intentional integration rollback B");

  try {
    const first = adapterA.transactionRunner(scope, async tx => {
      await tx.query(
        "INSERT INTO public.fx_account_risk_state (tenant_id, account_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        [tenantId, accountId]
      );
      await tx.query(
        "SELECT tenant_id FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE",
        [tenantId, accountId]
      );
      signalStarted();
      await release;
      throw rollbackA;
    });
    await started;
    const second = adapterB.transactionRunner(scope, async tx => {
      await tx.query(
        "INSERT INTO public.fx_account_risk_state (tenant_id, account_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        [tenantId, accountId]
      );
      await tx.query(
        "SELECT tenant_id FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE",
        [tenantId, accountId]
      );
      throw rollbackB;
    });
    await delay(150);
    releaseFirst();
    await assert.rejects(first, error => error === rollbackA);
    await assert.rejects(second, error => error === rollbackB);

    const verify = await poolA.connect();
    try {
      await verify.query("BEGIN");
      await verify.query(
        "SELECT set_config('app.tenant_id',$1,true), set_config('app.account_id',$2,true)",
        [tenantId, accountId]
      );
      const rows = await verify.query(
        "SELECT count(*)::int AS count FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2",
        [tenantId, accountId]
      );
      assert.equal(rows.rows[0].count, 0, "rolled-back concurrent initialization must leave no account row");
      await verify.query("ROLLBACK");
    } finally {
      verify.release();
    }
  } finally {
    releaseFirst();
    await Promise.all([adapterA.close(), adapterB.close()]);
    await Promise.all([poolA.end(), poolB.end()]);
  }
});

test("Neon integration: transaction-local tenant/account GUCs do not leak across pooled transactions", { skip }, async () => {
  const pool = makePool();
  const adapter = createNeonFxReservationAdapter({ pool, maxAttempts: 1 });
  const tenantA = "integration-scope-a-" + randomUUID();
  const accountA = "account-" + randomUUID();
  const tenantB = "integration-scope-b-" + randomUUID();
  const accountB = "account-" + randomUUID();
  try {
    const a = await adapter.transactionRunner({ tenantId: tenantA, accountId: accountA, operation: "reserve" }, async tx => {
      const q = await tx.query("SELECT current_setting('app.tenant_id',true) AS tenant_id,current_setting('app.account_id',true) AS account_id");
      assert.equal(q.rows[0].tenant_id, tenantA);
      assert.equal(q.rows[0].account_id, accountA);
      return true;
    });
    const b = await adapter.transactionRunner({ tenantId: tenantB, accountId: accountB, operation: "reserve" }, async tx => {
      const q = await tx.query("SELECT current_setting('app.tenant_id',true) AS tenant_id,current_setting('app.account_id',true) AS account_id");
      assert.equal(q.rows[0].tenant_id, tenantB);
      assert.equal(q.rows[0].account_id, accountB);
      return true;
    });
    assert.equal(a && b, true);
  } finally {
    await adapter.close();
    await pool.end();
  }
});
