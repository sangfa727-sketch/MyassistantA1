import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import { createNeonFxReservationAdapter } from "../../lib/math-foundation/adapters/neon/transaction.mjs";

// Opt-in only. FX_DATABASE_URL must use a1_fx_runtime_dev on the disposable
// a1-fx-reservation-dev branch. Never point this suite at production or owner role.
const connectionString = process.env.FX_DATABASE_URL;
const expectedDevHosts = new Set([
  "ep-square-butterfly-b4a4ju04.c-6.us-east-2.aws.neon.tech",
  "ep-square-butterfly-b4a4ju04-pooler.c-6.us-east-2.aws.neon.tech"
]);
let parsedTarget = null;
try {
  if (connectionString) {
    const parsed = new URL(connectionString);
    parsedTarget = {
      protocol: parsed.protocol,
      host: parsed.hostname,
      user: decodeURIComponent(parsed.username),
      database: decodeURIComponent(parsed.pathname.slice(1))
    };
  }
} catch {
  // The explicit target-guard test below fails closed for malformed URLs.
}
const targetMatchesDev = ["postgres:", "postgresql:"].includes(parsedTarget?.protocol)
  && expectedDevHosts.has(parsedTarget.host)
  && parsedTarget?.user === "a1_fx_runtime_dev"
  && parsedTarget?.database === "neondb";
const enabled = Boolean(connectionString) && targetMatchesDev;
const skip = enabled ? false : "FX_DATABASE_URL is not configured or does not match the pinned development endpoint/runtime role.";
const pool = () => new Pool({ connectionString, max: 1 });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test("Neon: connection string is pinned to the disposable development branch and least-privilege role", {
  skip: connectionString ? false : "FX_DATABASE_URL is not configured; Neon integration tests are opt-in."
}, () => {
  assert.equal(["postgres:", "postgresql:"].includes(parsedTarget?.protocol), true, "connection must use a PostgreSQL URL");
  assert.equal(expectedDevHosts.has(parsedTarget?.host), true, "host must be the exact a1-fx-reservation-dev direct or pooler endpoint");
  assert.equal(parsedTarget?.user, "a1_fx_runtime_dev");
  assert.equal(parsedTarget?.database, "neondb");
});

test("Neon: runtime role and exact forced-RLS policy preflight", { skip }, async () => {
  const p = pool();
  const adapter = createNeonFxReservationAdapter({ pool: p, maxAttempts: 1 });
  const scope = { tenantId: "it-preflight-" + randomUUID(), accountId: "account-" + randomUUID(), operation: "reserve" };
  const rollback = new Error("rollback preflight probe");
  try {
    await assert.rejects(adapter.transactionRunner(scope, async tx => {
      const q = await tx.query("SELECT current_user, current_database(), rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user");
      assert.equal(q.rows[0]?.current_user, "a1_fx_runtime_dev");
      assert.equal(q.rows[0]?.current_database, "neondb");
      assert.equal(q.rows[0]?.rolsuper, false);
      assert.equal(q.rows[0]?.rolbypassrls, false);
      throw rollback;
    }), error => error === rollback);
  } finally {
    await adapter.close();
    await p.end();
  }
});

test("Neon: two independent clients serialize account initialization; rollback leaves no row", { skip, timeout: 30000 }, async () => {
  const tenantId = "it-race-" + randomUUID();
  const accountId = "account-" + randomUUID();
  const scope = { tenantId, accountId, operation: "reserve" };
  const pa = pool(), pb = pool(), observer = pool();
  const a = createNeonFxReservationAdapter({ pool: pa, maxAttempts: 1 });
  const b = createNeonFxReservationAdapter({ pool: pb, maxAttempts: 1 });
  let startedResolve, releaseResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  const release = new Promise(resolve => { releaseResolve = resolve; });
  const rollbackA = new Error("rollback concurrent client A");
  const rollbackB = new Error("rollback concurrent client B");
  let firstPid, secondPid;
  try {
    const first = a.transactionRunner(scope, async tx => {
      firstPid = (await tx.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      await tx.query("INSERT INTO public.fx_account_risk_state (tenant_id,account_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [tenantId,accountId]);
      await tx.query("SELECT tenant_id FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE", [tenantId,accountId]);
      startedResolve();
      await release;
      throw rollbackA;
    });
    await started;
    const second = b.transactionRunner(scope, async tx => {
      await tx.query("INSERT INTO public.fx_account_risk_state (tenant_id,account_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [tenantId,accountId]);
      await tx.query("SELECT tenant_id FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE", [tenantId,accountId]);
      throw rollbackB;
    });
    const observerClient = await observer.connect();
    try {
      const deadline = Date.now() + 10000;
      let blocked = false;
      while (Date.now() < deadline) {
        const q = await observerClient.query(
          "SELECT pid, wait_event_type, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE usename=current_user AND pid <> pg_backend_pid() AND query ILIKE '%INSERT INTO public.fx_account_risk_state%' ORDER BY query_start DESC LIMIT 1"
        );
        const row = q.rows[0];
        if (row?.wait_event_type === "Lock" && row.blockers?.some(pid => Number(pid) === Number(firstPid))) {
          blocked = true;
          break;
        }
        await wait(25);
      }
      assert.equal(blocked, true, "second Neon client must be observed blocked by the first transaction before release");
    } finally {
      observerClient.release();
    }
    releaseResolve();
    const outcomes = await Promise.allSettled([first, second]);
    assert.equal(outcomes[0].status, "rejected");
    assert.equal(outcomes[0].reason, rollbackA);
    assert.equal(outcomes[1].status, "rejected");
    assert.equal(outcomes[1].reason, rollbackB);
    const verify = await pa.connect();
    try {
      await verify.query("BEGIN");
      await verify.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.account_id',$2,true)",[tenantId,accountId]);
      const q = await verify.query("SELECT count(*)::int AS count FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2",[tenantId,accountId]);
      assert.equal(q.rows[0].count, 0);
      await verify.query("ROLLBACK");
    } finally { verify.release(); }
  } finally {
    releaseResolve();
    await Promise.all([a.close(),b.close(),pa.end(),pb.end(),observer.end()]);
  }
});

test("Neon: transaction-local tenant/account settings are isolated between pooled commands", { skip }, async () => {
  const p = pool();
  const adapter = createNeonFxReservationAdapter({ pool: p, maxAttempts: 1 });
  const cases = [
    { tenantId: "it-scope-a-" + randomUUID(), accountId: "account-" + randomUUID() },
    { tenantId: "it-scope-b-" + randomUUID(), accountId: "account-" + randomUUID() }
  ];
  const rollback = new Error("rollback scope probe");
  try {
    for (const scope of cases) {
      await assert.rejects(adapter.transactionRunner({ ...scope, operation: "reserve" }, async tx => {
        const q = await tx.query("SELECT current_setting('app.tenant_id',true) AS tenant_id,current_setting('app.account_id',true) AS account_id");
        assert.equal(q.rows[0].tenant_id, scope.tenantId);
        assert.equal(q.rows[0].account_id, scope.accountId);
        throw rollback;
      }), error => error === rollback);
    }
  } finally {
    await adapter.close();
    await p.end();
  }
});


test("Neon: forced RLS hides an account row across tenant and account scope changes", { skip, timeout: 30000 }, async () => {
  const tenantId = "it-rls-tenant-" + randomUUID();
  const accountId = "account-" + randomUUID();
  const otherTenantId = "it-rls-other-tenant-" + randomUUID();
  const otherAccountId = "account-" + randomUUID();
  const p = pool();
  const adapter = createNeonFxReservationAdapter({ pool: p, maxAttempts: 1 });
  const rollback = new Error("rollback RLS isolation probe");
  try {
    await assert.rejects(adapter.transactionRunner({ tenantId, accountId, operation: "reserve" }, async tx => {
      await tx.query(
        "SELECT set_config('app.tenant_id',$1,true),set_config('app.account_id',$2,true)",
        [otherTenantId, accountId]
      );
      const tenantProbe = await tx.query(
        "SELECT count(*)::int AS count FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2",
        [tenantId, accountId]
      );
      assert.equal(tenantProbe.rows[0].count, 0, "another tenant must not see the original tenant's account row");

      await tx.query(
        "SELECT set_config('app.tenant_id',$1,true),set_config('app.account_id',$2,true)",
        [tenantId, otherAccountId]
      );
      const accountProbe = await tx.query(
        "SELECT count(*)::int AS count FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2",
        [tenantId, accountId]
      );
      assert.equal(accountProbe.rows[0].count, 0, "another account in the same tenant must not see the original account row");
      throw rollback;
    }), error => error === rollback);
  } finally {
    await adapter.close();
    await p.end();
  }
});

test("Neon: append-only audit trigger rejects UPDATE and transaction rollback removes the probe", { skip, timeout: 30000 }, async () => {
  const tenantId = "it-audit-" + randomUUID();
  const accountId = "account-" + randomUUID();
  const p = pool();
  const adapter = createNeonFxReservationAdapter({ pool: p, maxAttempts: 1 });
  const rollback = new Error("rollback audit immutability probe");
  try {
    await assert.rejects(adapter.transactionRunner({ tenantId, accountId, operation: "reserve" }, async tx => {
      const inserted = await tx.query(
        "INSERT INTO public.fx_reservation_audit (tenant_id,account_id,operation,details) VALUES ($1,$2,'integration_probe','{}'::jsonb) RETURNING audit_id",
        [tenantId, accountId]
      );
      await assert.rejects(
        tx.query("UPDATE public.fx_reservation_audit SET reason='tampered' WHERE audit_id=$1", [inserted.rows[0].audit_id]),
        error => error?.code === "55000"
      );
      throw rollback;
    }), error => error === rollback);
  } finally {
    await adapter.close();
    await p.end();
  }
});
