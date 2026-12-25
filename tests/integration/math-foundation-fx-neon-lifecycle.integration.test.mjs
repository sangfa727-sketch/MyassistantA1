import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createNeonFxReservationDomainAdapter } from "../../lib/math-foundation/adapters/neon/fx-reservation-adapter.mjs";

// This suite intentionally writes durable fixtures and append-only audit rows.
// It is restricted to the dedicated a1-fx-lifecycle-test Neon branch.
const connectionString = process.env.FX_LIFECYCLE_DATABASE_URL;
const allowedHost = "ep-damp-moon-b4a5om6l.c-6.us-east-2.aws.neon.tech";
let target;
try {
  if (connectionString) {
    const u = new URL(connectionString);
    target = { protocol:u.protocol, host:u.hostname, user:decodeURIComponent(u.username), database:decodeURIComponent(u.pathname.slice(1)) };
  }
} catch { /* fail closed in the target guard */ }
const targetOk = ["postgres:","postgresql:"].includes(target?.protocol) &&
  target.host === allowedHost && target.user === "a1_fx_runtime_dev" && target.database === "neondb";
const enabled = Boolean(connectionString) && targetOk;
const skip = enabled ? false : "FX_LIFECYCLE_DATABASE_URL is absent or not pinned to the dedicated lifecycle-test branch/runtime role.";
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
function makeAdapter(ttl=30000) {
  return createNeonFxReservationDomainAdapter({
    connectionString, max:6, maxAttempts:5, reservationTtlMs:ttl,
    loadAdmissionPolicy:async () => makePolicy()
  });
}
async function reserve(adapter,scope,key="reserve-"+randomUUID(),request={symbol:"EURUSD",risk:"10"}) {
  return adapter.reserve({...scope,idempotencyKey:key,requestDigest:digest(request),request});
}
async function auditCount(adapter,scope) {
  return adapter.transactionRunner({...scope,operation:"reserve",idempotencyKey:"audit-"+randomUUID(),requestDigest:digest(scope)},async tx=>{
    const q=await tx.query("SELECT count(*)::int AS count FROM public.fx_reservation_audit WHERE tenant_id=$1 AND account_id=$2",[scope.tenantId,scope.accountId]);
    return q.rows[0].count;
  });
}

test("Neon lifecycle connection is pinned to dedicated branch and least-privilege role", {
  skip: connectionString ? false : "Live lifecycle tests are opt-in until FX_LIFECYCLE_DATABASE_URL is configured."
}, () => {
  assert.ok(["postgres:","postgresql:"].includes(target?.protocol),"PostgreSQL protocol required");
  assert.equal(target?.host,allowedHost,"must use a1-fx-lifecycle-test endpoint");
  assert.equal(target?.user,"a1_fx_runtime_dev");
  assert.equal(target?.database,"neondb");
});

test("reserve: concurrent risk-limit admissions serialize and only one reservation is admitted", {skip,timeout:60000}, async()=>{
  const adapter=makeAdapter(); const scope=makeScope();
  try {
    const policy=makePolicy(); policy.proposedRiskAmount="10"; policy.maxAggregateRiskAmount="15";
    adapter.close; // keep adapter API immutable; policy is supplied through a dedicated instance below.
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
      const state=await limited.transactionRunner({...scope,operation:"reserve",idempotencyKey:"count-"+randomUUID(),requestDigest:digest(scope)},async tx=>{
        const q=await tx.query("SELECT count(*)::int AS count FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2 AND status='ACTIVE'",[scope.tenantId,scope.accountId]);
        return q.rows[0].count;
      });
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
    const count=await adapter.transactionRunner({...scope,operation:"reserve",idempotencyKey:"count-"+randomUUID(),requestDigest:digest(scope)},async tx=>{
      const q=await tx.query("SELECT count(*)::int AS count FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2",[scope.tenantId,scope.accountId]);
      return q.rows[0].count;
    });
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
    const integrity=await adapter.transactionRunner({...scope,operation:"reserve",idempotencyKey:"verify-"+randomUUID(),requestDigest:digest(scope)},async tx=>{
      const q=await tx.query(`SELECT r.status,r.version,r.consumed_position_id,
        (SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,
        (SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='consumed') AS audits
        FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,
        [scope.tenantId,scope.accountId,reservation.reservationId]);
      return q.rows[0];
    });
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
    const state=await adapter.transactionRunner({...scope,operation:"reserve",idempotencyKey:"verify-"+randomUUID(),requestDigest:digest(scope)},async tx=>{
      const q=await tx.query(`SELECT r.status,(SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions
        FROM public.fx_risk_reservations r WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=$3`,[scope.tenantId,scope.accountId,r.reservationId]);
      return q.rows[0];
    });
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
    const state=await adapter.transactionRunner({...scope,operation:"reserve",idempotencyKey:"verify-"+randomUUID(),requestDigest:digest(scope)},async tx=>{
      const q=await tx.query("SELECT status,version,(SELECT count(*)::int FROM public.fx_paper_positions p WHERE p.tenant_id=r.tenant_id AND p.account_id=r.account_id AND p.reservation_id=r.reservation_id) AS positions,(SELECT count(*)::int FROM public.fx_reservation_audit a WHERE a.tenant_id=r.tenant_id AND a.account_id=r.account_id AND a.reservation_id=r.reservation_id AND a.operation='expired') AS audits FROM public.fx_risk_reservations r WHERE tenant_id=$1 AND account_id=$2 AND reservation_id=$3",[scope.tenantId,scope.accountId,r.reservationId]);
      return q.rows[0];
    });
    assert.equal(state.status,"EXPIRED"); assert.equal(Number(state.version),1); assert.equal(state.positions,0); assert.equal(state.audits,1);
  } finally { await adapter.close(); }
});
