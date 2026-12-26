import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import { createNeonFxReservationDomainAdapter } from "../../lib/math-foundation/adapters/neon/fx-reservation-adapter.mjs";

// This suite intentionally writes durable fixtures and append-only audit rows.
// It uses the existing disposable a1-fx-reservation-dev branch and least-privilege role.
// Every test creates a unique tenant/account scope; never point FX_DATABASE_URL at production.
const connectionString = process.env.FX_DATABASE_URL;
const allowedHosts = new Set(["ep-square-butterfly-b4a4ju04.c-6.us-east-2.aws.neon.tech","ep-square-butterfly-b4a4ju04-pooler.c-6.us-east-2.aws.neon.tech"]);
let target;
try {
  if (connectionString) {
    const u = new URL(connectionString);
    target = { protocol:u.protocol, host:u.hostname, user:decodeURIComponent(u.username), database:decodeURIComponent(u.pathname.slice(1)) };
  }
} catch { /* fail closed in the target guard */ }
const targetOk = ["postgres:","postgresql:"].includes(target?.protocol) &&
  allowedHosts.has(target.host) && target.user === "a1_fx_runtime_dev" && target.database === "neondb";
const enabled = Boolean(connectionString) && targetOk;
const skip = enabled ? false : "FX_DATABASE_URL is absent or not pinned to the disposable reservation development endpoint/runtime role.";
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const makeScope = () => ({ tenantId:"it-lifecycle-"+randomUUID(), accountId:"acct-"+randomUUID() });
const makePolicy = () => ({
  accountCurrency:"USD", riskAmountsCurrency:"USD",
  riskGate:{status:"clear",allowNewTrades:true},
  proposedRiskAmount:"10", maxAggregateRiskAmount:"100", maxOpenPositions:10,
  maxSnapshotAgeMs:10000,
  approvedPosition:{symbol:"EURUSD",direction:"long",quantity:"1000",entryPrice:"1.10000",stopPrice:"1.09000",targetPrice:"1.12000"}
});
function makeAdapter(ttl=30000, pool) {
  return createNeonFxReservationDomainAdapter({
    connectionString, pool, max:6, maxAttempts:5, reservationTtlMs:ttl,
    loadAdmissionPolicy:async () => makePolicy()
  });
}
function poolWithCommitResponseLoss() {
  const realPool = new Pool({ connectionString, max:6 });
  let loseNextCommit = true;
  return {
    async connect() {
      const client = await realPool.connect();
      return {
        async query(sql, params) {
          const result = await client.query(sql, params);
          if (loseNextCommit && String(sql).trim().toUpperCase() === "COMMIT") {
            loseNextCommit = false;
            const error = new Error("Simulated transport loss after PostgreSQL committed.");
            error.code = "ECONNRESET";
            throw error;
          }
          return result;
        },
        release: (...args) => client.release(...args)
      };
    },
    end: () => realPool.end()
  };
}
async function reserve(adapter,scope,key="reserve-"+randomUUID(),request={symbol:"EURUSD",risk:"10"}) {
  return adapter.reserve({...scope,idempotencyKey:key,requestDigest:digest(request),request});
}
// The domain adapter deliberately exposes commands only; inspect persisted state
// through an independent least-privilege pool with transaction-local RLS scope.
async function readScoped(scope, sql, params) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  let began = false;
  try {
    await client.query("BEGIN"); began = true;
    await client.query("SELECT set_config('app.tenant_id',$1,true), set_config('app.account_id',$2,true)",[scope.tenantId,scope.accountId]);
    const result = await client.query(sql,params);
    await client.query("ROLLBACK"); began = false;
    return result.rows;
  } finally {
    if (began) { try { await client.query("ROLLBACK"); } catch {} }
    client.release();
    await pool.end();
  }
}
test("Neon lifecycle connection is pinned to disposable reservation branch and least-privilege role", {
  skip: connectionString ? false : "Live lifecycle tests are opt-in until FX_DATABASE_URL is configured."
}, () => {
  assert.ok(["postgres:","postgresql:"].includes(target?.protocol),"PostgreSQL protocol required");
  assert.equal(allowedHosts.has(target?.host),true,"must use exact a1-fx-reservation-dev direct or pooler endpoint");
  assert.equal(target?.user,"a1_fx_runtime_dev");
  assert.equal(target?.database,"neondb");
});

test("reserve: concurrent risk-limit admissions serialize and only one reservation is admitted", {skip,timeout:60000}, async()=>{
  const adapter=makeAdapter(); const scope=makeScope();
  try {
    const policy=makePolicy(); policy.proposedRiskAmount="10"; policy.maxAggregateRiskAmount="15";
    const limited=createNeonFxReservationDomainAdapter({
      connectionString,max:6,maxAttempts:5,reservationTtlMs:30000,
      loadAdmissionPolicy:async()=>policy
    });
    try {
      const outcomes=await Promise.all([
        reserve(limited,scope,"reserve-race-a",{trade:"A"}),
        reserve(limited,scope,"reserve-race-b",{trade:"B"})
      ]);
      assert.deepEqual(outcomes.map(x=>x.decision).sort(),["deny","reserved"]);
      const rows=await readScoped(scope,"SELECT count(*)::int AS count FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2 AND status='ACTIVE'",[scope.tenantId,scope.accountId]);
      const state=rows[0].count;
      assert.equal(state,1);
    } finally { await limited.close(); }
  } finally { await adapter.close(); }
});

test("reserve: matching idempotency request replays the durable outcome without a second reservation", {skip,timeout:60000},async()=>{
  const adapter=makeAdapter(); const scope=makeScope(); const request={symbol:"EURUSD",risk:"10"}; const key="reserve-replay-"+randomUUID();
  try {
    const first=await reserve(adapter,scope,key,request);
    const replay=await reserve(adapter,scope,key,request);
    assert.equal(first.decision,"reserved");
    assert.equal(replay.decision,"replay");
    const rows=await readScoped(scope,"SELECT count(*)::int AS count FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2",[scope.tenantId,scope.accountId]);
    const count=rows[0].count;
    assert.equal(count,1);
  } finally { await adapter.close(); }
});

test("consume: reservation, paper position, idempotency outcome and audit transition commit atomically", {skip,timeout:60000},async()=>{
  const adapter=makeAdapter(); const scope=makeScope();
  try {
    const created=await reserve(adapter,scope);
    assert.equal(created.decision,"reserved");
    const reservation=created.reservation;
    const payload=reservation.approvedPosition;
    const command={...scope,idempotencyKey:"consume-"+randomUUID(),requestDigest:digest({reservationId:reservation.reservationId,payload}),reservationId:reservation.reservationId,expectedVersion:reservation.version,positionId:"paper-"+randomUUID(),positionPayload:payload};
    const result=await adapter.consume(command);
    assert.equal(result.decision,"consumed");
    assert.equal(result.position.reservationId,reservation.reservationId);
    const replay=await adapter.consume(command);
    assert.equal(replay.decision,"replay");
    const integrityRows=await readScoped(scope,`SELECT r.status,r.version,r.consumed_position_id,
      (SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,
      (SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='consumed') AS audits
      FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,[scope.tenantId,scope.accountId,reservation.reservationId]);
    const integrity=integrityRows[0];
    assert.equal(integrity.status,"CONSUMED"); assert.equal(Number(integrity.version),1);
    assert.equal(integrity.positions,1); assert.equal(integrity.audits,1);
    assert.equal(integrity.consumed_position_id,command.positionId);
  } finally { await adapter.close(); }
});

test("consume versus release: one terminal transition wins and no duplicate paper position is created", {skip,timeout:60000},async()=>{
  const adapter=makeAdapter(); const scope=makeScope();
  try {
    const created=await reserve(adapter,scope); const r=created.reservation;
    const consumeCommand={...scope,idempotencyKey:"consume-race-"+randomUUID(),requestDigest:digest("consume"),reservationId:r.reservationId,expectedVersion:r.version,positionId:"paper-"+randomUUID(),positionPayload:r.approvedPosition};
    const releaseCommand={...scope,idempotencyKey:"release-race-"+randomUUID(),requestDigest:digest("release"),reservationId:r.reservationId,expectedVersion:r.version};
    const outcomes=await Promise.allSettled([adapter.consume(consumeCommand),adapter.release(releaseCommand)]);
    assert.equal(outcomes.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(outcomes.filter(x=>x.status==="rejected").length,1);
    const stateRows=await readScoped(scope,`SELECT r.status,(SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions
      FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,[scope.tenantId,scope.accountId,r.reservationId]);
    const state=stateRows[0];
    assert.ok(["CONSUMED","RELEASED"].includes(state.status));
    assert.equal(state.positions,state.status==="CONSUMED"?1:0);
  } finally { await adapter.close(); }
});

test("expiry: expired reservation cannot be consumed and worker records one terminal expiry", {skip,timeout:60000},async()=>{
  const adapter=makeAdapter(1000); const scope=makeScope();
  try {
    const created=await reserve(adapter,scope); const r=created.reservation;
    await wait(1250);
    const result=await adapter.expire({...scope,idempotencyKey:"expire-"+randomUUID(),requestDigest:digest("expire"),batchSize:10});
    assert.equal(result.decision,"processed"); assert.equal(result.expiredCount,1);
    await assert.rejects(adapter.consume({...scope,idempotencyKey:"consume-expired-"+randomUUID(),requestDigest:digest("consume-expired"),reservationId:r.reservationId,expectedVersion:r.version,positionId:"paper-"+randomUUID(),positionPayload:r.approvedPosition}),{code:"FX_RESERVATION_TERMINAL_CONFLICT"});
    const stateRows=await readScoped(scope,"SELECT r.status,r.version,(SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,(SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='expire') AS audits FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3",[scope.tenantId,scope.accountId,r.reservationId]);
    const state=stateRows[0];
    assert.equal(state.status,"EXPIRED"); assert.equal(Number(state.version),1); assert.equal(state.positions,0); assert.equal(state.audits,1);
  } finally { await adapter.close(); }
});


test("reserve: unknown commit response is recovered after adapter and pool restart", {skip,timeout:60000},async()=>{
  const firstPool=poolWithCommitResponseLoss();
  const firstAdapter=makeAdapter(30000,firstPool);
  const scope=makeScope();
  const request={symbol:"EURUSD",risk:"10"};
  const key="reserve-unknown-commit-restart-"+randomUUID();
  try {
    await assert.rejects(
      reserve(firstAdapter,scope,key,request),
      error=>error?.code==="ECONNRESET"
    );
  } finally {
    // Dispose the original adapter and every pooled connection before recovery.
    await firstAdapter.close();
    await firstPool.end();
  }

  // A fresh adapter creates a new Pool and has no in-memory state from the
  // failed request. Recovery must therefore come only from durable DB records.
  const restartedAdapter=makeAdapter();
  try {
    const replay=await reserve(restartedAdapter,scope,key,request);
    assert.equal(replay.decision,"replay");
    const rows=await readScoped(scope,`SELECT
      (SELECT count(*)::int FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2) AS reservations,
      (SELECT count(*)::int FROM public.fx_reservation_idempotency WHERE tenant_id=$1 AND account_id=$2 AND operation='reserve' AND idempotency_key=$3) AS idempotency_records`,[scope.tenantId,scope.accountId,key]);
    assert.equal(rows[0].reservations,1);
    assert.equal(rows[0].idempotency_records,1);
  } finally {
    await restartedAdapter.close();
  }
});


test("reserve: unknown commit response recovers across an actual OS process restart", {skip,timeout:120000},async()=>{
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { fileURLToPath } = await import("node:url");
  const execFileAsync=promisify(execFile);
  const scope=makeScope();
  const request={symbol:"EURUSD",risk:"10"};
  const key="reserve-os-process-recovery-"+randomUUID();
  const helper=fileURLToPath(new URL("./helpers/fx-neon-process-recovery-child.mjs",import.meta.url));
  const env={...process.env,FX_PROCESS_RECOVERY_COMMAND:JSON.stringify({scope,request,key})};

  // Process one commits successfully, then loses the COMMIT response and exits.
  await execFileAsync(process.execPath,[helper,"commit-loss"],{env,timeout:60000});
  // Process two starts with a new V8 heap and a new Neon Pool. Only durable
  // idempotency state can produce the replay result.
  await execFileAsync(process.execPath,[helper,"recover"],{env,timeout:60000});

  const rows=await readScoped(scope,`SELECT
    (SELECT count(*)::int FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2) AS reservations,
    (SELECT count(*)::int FROM public.fx_reservation_idempotency WHERE tenant_id=$1 AND account_id=$2 AND operation='reserve' AND idempotency_key=$3) AS idempotency_records`,[scope.tenantId,scope.accountId,key]);
  assert.equal(rows[0].reservations,1);
  assert.equal(rows[0].idempotency_records,1);
});


test("consume: unknown commit response recovers across an actual OS process restart", {skip,timeout:120000},async()=>{
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { fileURLToPath } = await import("node:url");
  const execFileAsync=promisify(execFile);
  const scope=makeScope();
  const seedAdapter=makeAdapter();
  let reservation;
  try {
    const created=await reserve(seedAdapter,scope);
    assert.equal(created.decision,"reserved");
    reservation=created.reservation;
  } finally {
    await seedAdapter.close();
  }

  const positionId="paper-os-process-"+randomUUID();
  const key="consume-os-process-recovery-"+randomUUID();
  const command={
    scope,
    request:{symbol:"EURUSD",risk:"10"},
    key,
    reservationId:reservation.reservationId,
    expectedVersion:reservation.version,
    positionId,
    positionPayload:reservation.approvedPosition
  };
  const helper=fileURLToPath(new URL("./helpers/fx-neon-process-recovery-child.mjs",import.meta.url));
  const env={...process.env,FX_PROCESS_RECOVERY_COMMAND:JSON.stringify(command)};

  // First process commits the consume transition and paper position, then loses
  // the COMMIT response and exits with no in-memory state.
  await execFileAsync(process.execPath,[helper,"consume-commit-loss"],{env,timeout:60000});
  // A new OS process must recover the committed result from durable idempotency.
  await execFileAsync(process.execPath,[helper,"consume-recover"],{env,timeout:60000});

  const rows=await readScoped(scope,`SELECT r.status,r.consumed_position_id,
    (SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,
    (SELECT count(*)::int FROM public.fx_reservation_idempotency i WHERE i.tenant_id=r.tenant_id AND i.account_id=r.account_id AND i.operation='consume' AND i.idempotency_key=$4) AS idempotency_records,
    (SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='consumed') AS consume_audits
    FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,
    [scope.tenantId,scope.accountId,reservation.reservationId,key]);
  assert.equal(rows[0].status,"CONSUMED");
  assert.equal(rows[0].consumed_position_id,positionId);
  assert.equal(rows[0].positions,1);
  assert.equal(rows[0].idempotency_records,1);
  assert.equal(rows[0].consume_audits,1);
});


test("release: unknown commit response recovers across an actual OS process restart", {skip,timeout:120000},async()=>{
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { fileURLToPath } = await import("node:url");
  const execFileAsync=promisify(execFile);
  const scope=makeScope();
  const seedAdapter=makeAdapter();
  let reservation;
  try {
    const created=await reserve(seedAdapter,scope);
    assert.equal(created.decision,"reserved");
    reservation=created.reservation;
  } finally {
    await seedAdapter.close();
  }

  const key="release-os-process-recovery-"+randomUUID();
  const command={scope,request:{reservationId:reservation.reservationId},key,reservationId:reservation.reservationId,expectedVersion:reservation.version};
  const helper=fileURLToPath(new URL("./helpers/fx-neon-process-recovery-child.mjs",import.meta.url));
  const env={...process.env,FX_PROCESS_RECOVERY_COMMAND:JSON.stringify(command)};

  await execFileAsync(process.execPath,[helper,"release-commit-loss"],{env,timeout:60000});
  await execFileAsync(process.execPath,[helper,"release-recover"],{env,timeout:60000});

  const rows=await readScoped(scope,`SELECT r.status,r.version,
    (SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,
    (SELECT count(*)::int FROM public.fx_reservation_idempotency i WHERE i.tenant_id=r.tenant_id AND i.account_id=r.account_id AND i.operation='release' AND i.idempotency_key=$4) AS idempotency_records,
    (SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='released') AS release_audits
    FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,
    [scope.tenantId,scope.accountId,reservation.reservationId,key]);
  assert.equal(rows[0].status,"RELEASED");
  assert.equal(Number(rows[0].version),1);
  assert.equal(rows[0].positions,0);
  assert.equal(rows[0].idempotency_records,1);
  assert.equal(rows[0].release_audits,1);
});


test("expiry: unknown commit response recovers across an actual OS process restart", {skip,timeout:120000},async()=>{
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { fileURLToPath } = await import("node:url");
  const execFileAsync=promisify(execFile);
  const scope=makeScope();
  const seedAdapter=makeAdapter(1000);
  let reservation;
  try {
    const created=await reserve(seedAdapter,scope);
    assert.equal(created.decision,"reserved");
    reservation=created.reservation;
  } finally {
    await seedAdapter.close();
  }

  await wait(1250);
  const key="expiry-os-process-recovery-"+randomUUID();
  const batchSize=10;
  const command={scope,request:{batchSize},key,batchSize};
  const helper=fileURLToPath(new URL("./helpers/fx-neon-process-recovery-child.mjs",import.meta.url));
  const env={...process.env,FX_PROCESS_RECOVERY_COMMAND:JSON.stringify(command)};

  await execFileAsync(process.execPath,[helper,"expiry-commit-loss"],{env,timeout:60000});
  await execFileAsync(process.execPath,[helper,"expiry-recover"],{env,timeout:60000});

  const rows=await readScoped(scope,`SELECT r.status,r.version,
    (SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,
    (SELECT count(*)::int FROM public.fx_reservation_idempotency i WHERE i.tenant_id=r.tenant_id AND i.account_id=r.account_id AND i.operation='expire' AND i.idempotency_key=$4) AS idempotency_records,
    (SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='expire') AS expiry_audits
    FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,
    [scope.tenantId,scope.accountId,reservation.reservationId,key]);
  assert.equal(rows[0].status,"EXPIRED");
  assert.equal(Number(rows[0].version),1);
  assert.equal(rows[0].positions,0);
  assert.equal(rows[0].idempotency_records,1);
  assert.equal(rows[0].expiry_audits,1);
});


test("expiry versus consume: an already-expired reservation cannot create a paper position", {skip,timeout:60000},async()=>{
  const adapter=makeAdapter(1000); const scope=makeScope();
  try {
    const created=await reserve(adapter,scope);
    assert.equal(created.decision,"reserved");
    const reservation=created.reservation;
    await wait(1250);
    const consumeCommand={
      ...scope,
      idempotencyKey:"consume-expiry-race-"+randomUUID(),
      requestDigest:digest({reservationId:reservation.reservationId,operation:"consume-after-expiry"}),
      reservationId:reservation.reservationId,
      expectedVersion:reservation.version,
      positionId:"paper-expiry-race-"+randomUUID(),
      positionPayload:reservation.approvedPosition
    };
    const expiryCommand={
      ...scope,
      idempotencyKey:"expire-consume-race-"+randomUUID(),
      requestDigest:digest({reservationId:reservation.reservationId,operation:"expire"}),
      batchSize:10
    };
    const outcomes=await Promise.allSettled([
      adapter.consume(consumeCommand),
      adapter.expire(expiryCommand)
    ]);
    assert.equal(outcomes[1].status,"fulfilled");
    assert.equal(outcomes[1].value.decision,"processed");
    assert.ok([0,1].includes(outcomes[1].value.expiredCount),"expiry worker may observe the terminal transition already committed by the competing command");
    if (outcomes[0].status === "fulfilled") {
      // If consume acquires the account lock first, the command itself performs
      // the expiry transition and returns an explicit expired outcome.
      assert.equal(outcomes[0].value.decision,"expired");
      assert.equal(outcomes[0].value.position,null);
    } else {
      assert.equal(outcomes[0].reason?.code,"FX_RESERVATION_TERMINAL_CONFLICT");
    }

    const rows=await readScoped(scope,`SELECT r.status,r.version,r.consumed_position_id,
      (SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,
      (SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='expire') AS expiry_audits,
      (SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='consumed') AS consume_audits
      FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,
      [scope.tenantId,scope.accountId,reservation.reservationId]);
    assert.equal(rows[0].status,"EXPIRED");
    assert.equal(Number(rows[0].version),1);
    assert.equal(rows[0].consumed_position_id,null);
    assert.equal(rows[0].positions,0);
    assert.equal(rows[0].expiry_audits,1);
    assert.equal(rows[0].consume_audits,0);
  } finally {
    await adapter.close();
  }
});
