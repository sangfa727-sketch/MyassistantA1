import { randomUUID } from "node:crypto";
import { createNeonFxReservationAdapter } from "./transaction.mjs";
import { runFxRiskReservationAdmissionCommand } from "../../fx-risk-reservation-orchestration.mjs";
import { runFxRiskReservationConsumeCommand } from "../../fx-risk-reservation-consume-orchestration.mjs";
import { runFxRiskReservationReleaseCommand } from "../../fx-risk-reservation-release-orchestration.mjs";
import { runFxRiskReservationExpiryWorker } from "../../fx-risk-reservation-expiry-worker.mjs";
import { canonicalizeFxReservationRequest } from "../../fx-risk-reservation-idempotency.mjs";

const plain = v => v !== null && typeof v === "object" && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const ms = v => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid database timestamp."); return n; };
const reservation = r => ({ reservationId:r.reservation_id, tenantId:r.tenant_id, accountId:r.account_id, version:Number(r.version), status:r.status, riskAmount:r.risk_amount, currency:r.currency_code, reservedAtMs:ms(r.reserved_at_ms), expiresAtMs:ms(r.expires_at_ms), approvedPosition:r.approved_position });
const transitionReservation = r => {
  const value={reservationId:r.reservation_id,accountId:r.account_id,status:r.status,version:Number(r.version),createdAtMs:ms(r.created_at_ms),expiresAtMs:ms(r.expires_at_ms)};
  if(r.status==="CONSUMED") value.positionId=r.consumed_position_id;
  return value;
};
const position = r => ({ positionId:r.position_id, reservationId:r.reservation_id, tenantId:r.tenant_id, accountId:r.account_id, positionPayload:r.position_payload });
const one = (r, label) => { if (r.rowCount !== 1 || r.rows?.length !== 1) throw new Error(label + " did not affect exactly one scoped row."); return r.rows[0]; };

/** Concrete SQL callbacks. Scope and policy must come from authenticated server context. */
export function createNeonFxReservationDomainAdapter({ connectionString, pool, max=4, maxAttempts=3, reservationTtlMs=300000, loadAdmissionPolicy }={}) {
  if (typeof loadAdmissionPolicy !== "function") throw new TypeError("Trusted loadAdmissionPolicy callback is required.");
  if (!Number.isSafeInteger(reservationTtlMs) || reservationTtlMs < 1000 || reservationTtlMs > 86400000) throw new RangeError("reservationTtlMs must be 1000..86400000.");
  const base = createNeonFxReservationAdapter({connectionString,pool,max,maxAttempts});
  async function findIdempotencyRecord(tx,s) {
    const q = await tx.query("SELECT idempotency_id,tenant_id,account_id,operation,idempotency_key,request_digest,outcome FROM public.fx_reservation_idempotency WHERE tenant_id=$1 AND account_id=$2 AND operation=$3 AND idempotency_key=$4 LIMIT 1",[s.tenantId,s.accountId,s.operation,s.idempotencyKey]);
    const r=q.rows[0]; return r ? {tenantId:r.tenant_id,accountId:r.account_id,operation:r.operation,idempotencyKey:r.idempotency_key,requestDigest:r.request_digest.trim(),recordId:String(r.idempotency_id),result:r.outcome} : null;
  }
  async function persistIdempotencyRecord(tx,s,outcome) {
    const q=await tx.query("INSERT INTO public.fx_reservation_idempotency (tenant_id,account_id,operation,idempotency_key,request_digest,outcome) VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (tenant_id,account_id,operation,idempotency_key) DO NOTHING RETURNING idempotency_id",[s.tenantId,s.accountId,s.operation,s.idempotencyKey,s.requestDigest,JSON.stringify(outcome)]);
    if(q.rowCount!==1) throw new Error("Idempotency uniqueness race; reload the durable outcome in a new transaction.");
  }
  async function audit(tx,s,e) {
    await tx.query("INSERT INTO public.fx_reservation_audit (tenant_id,account_id,reservation_id,operation,actor_id,correlation_id,previous_state,next_state,previous_version,next_version,reason,details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)",[s.tenantId,s.accountId,e.reservationId??null,e.operation,e.actorId??null,e.correlationId??null,e.previousState??null,e.nextState??null,e.previousVersion??null,e.nextVersion??null,e.reason??null,JSON.stringify(e.details??{})]);
  }
  async function expireActiveReservations(tx,s) {
    const q=await tx.query("WITH due AS (SELECT reservation_id FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2 AND status='ACTIVE' AND expires_at<=clock_timestamp() ORDER BY expires_at,reservation_id LIMIT 500 FOR UPDATE) UPDATE public.fx_risk_reservations r SET status='EXPIRED',version=r.version+1,updated_at=clock_timestamp() FROM due WHERE r.tenant_id=$1 AND r.account_id=$2 AND r.reservation_id=due.reservation_id RETURNING r.reservation_id,r.version",[s.tenantId,s.accountId]);
    if(q.rowCount>0) await tx.query("UPDATE public.fx_account_risk_state SET state_version=state_version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND account_id=$2",[s.tenantId,s.accountId]);
    for(const r of q.rows) await audit(tx,s,{reservationId:r.reservation_id,operation:"expire",previousState:"ACTIVE",nextState:"EXPIRED",previousVersion:Number(r.version)-1,nextVersion:Number(r.version),reason:"expired_before_admission"});
  }
  async function loadAdmissionInput(tx,s,untrustedRequest,onTrustedPolicy) {
    const t=await tx.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms"); const nowMs=ms(t.rows[0]?.now_ms);
    const policy=await loadAdmissionPolicy({transaction:tx,scope:s,nowMs,request:untrustedRequest}); if(!plain(policy)) throw new TypeError("Admission policy loader must return a plain object."); if(!plain(policy.approvedPosition)) throw new TypeError("Trusted admission policy must return approvedPosition terms."); onTrustedPolicy(policy);
    const [a,rs,ps]=await Promise.all([
      tx.query("SELECT policy_version,state_version FROM public.fx_account_risk_state WHERE tenant_id=$1 AND account_id=$2",[s.tenantId,s.accountId]),
      tx.query("SELECT reservation_id,tenant_id,account_id,status,risk_amount::text AS risk_amount,currency_code FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2 AND status='ACTIVE' AND expires_at>to_timestamp($3::double precision/1000) ORDER BY reservation_id",[s.tenantId,s.accountId,nowMs]),
      tx.query("SELECT p.position_id,p.tenant_id,p.account_id,r.risk_amount::text AS risk_amount,r.currency_code FROM public.fx_paper_positions p JOIN public.fx_risk_reservations r ON r.tenant_id=p.tenant_id AND r.account_id=p.account_id AND r.reservation_id=p.reservation_id WHERE p.tenant_id=$1 AND p.account_id=$2 AND r.status='CONSUMED' ORDER BY p.position_id",[s.tenantId,s.accountId])
    ]);
    if(a.rowCount!==1) throw new Error("Locked account risk state row is missing.");
    return {capacityInput:{tenantId:s.tenantId,expectedTenantId:s.tenantId,accountId:s.accountId,expectedAccountId:s.accountId,accountCurrency:policy.accountCurrency,openPositions:ps.rows.map(r=>({positionId:r.position_id,tenantId:r.tenant_id,accountId:r.account_id,status:"OPEN",riskAmount:r.risk_amount,currency:r.currency_code})),reservations:rs.rows.map(r=>({reservationId:r.reservation_id,tenantId:r.tenant_id,accountId:r.account_id,status:r.status,riskAmount:r.risk_amount,currency:r.currency_code}))},admissionInput:{accountId:s.accountId,expectedAccountId:s.accountId,accountCurrency:policy.accountCurrency,riskAmountsCurrency:policy.riskAmountsCurrency??policy.accountCurrency,snapshotCapturedAtMs:nowMs,nowMs,maxSnapshotAgeMs:policy.maxSnapshotAgeMs,riskGate:policy.riskGate,proposedRiskAmount:policy.proposedRiskAmount,maxAggregateRiskAmount:policy.maxAggregateRiskAmount,maxOpenPositions:policy.maxOpenPositions}};
  }
  async function createReservation(tx,s,admission,approvedTerms) {
    if(!plain(approvedTerms)) throw new TypeError("Trusted approved position terms are required.");
    const approved=JSON.parse(canonicalizeFxReservationRequest({...approvedTerms,riskAmount:admission.admission.risk.proposedRiskAmount,currency:admission.capacity.accountCurrency}).canonicalJson);
    const id=randomUUID();
    const q=await tx.query("INSERT INTO public.fx_risk_reservations (reservation_id,tenant_id,account_id,status,risk_amount,currency_code,expires_at,approved_position) VALUES ($1,$2,$3,'ACTIVE',$4,$5,clock_timestamp()+($6::bigint*interval '1 millisecond'),$7::jsonb) RETURNING reservation_id,tenant_id,account_id,version,status,risk_amount::text AS risk_amount,currency_code,floor(extract(epoch FROM reserved_at)*1000)::bigint AS reserved_at_ms,floor(extract(epoch FROM expires_at)*1000)::bigint AS expires_at_ms,approved_position",[id,s.tenantId,s.accountId,admission.admission.risk.proposedRiskAmount,admission.capacity.accountCurrency,reservationTtlMs,JSON.stringify(approved)]);
    const row=one(q,"Reservation insert"); await tx.query("UPDATE public.fx_account_risk_state SET state_version=state_version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND account_id=$2",[s.tenantId,s.accountId]); await audit(tx,s,{reservationId:id,operation:"reserve",nextState:"ACTIVE",nextVersion:0,reason:"risk_admission_approved"}); return reservation(row);
  }
  async function loadReservation(tx,s,id) {
    const [t,q]=await Promise.all([tx.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms"),tx.query("SELECT reservation_id,tenant_id,account_id,version,status,risk_amount::text AS risk_amount,currency_code,floor(extract(epoch FROM reserved_at)*1000)::bigint AS reserved_at_ms,floor(extract(epoch FROM created_at)*1000)::bigint AS created_at_ms,floor(extract(epoch FROM expires_at)*1000)::bigint AS expires_at_ms,consumed_position_id,approved_position FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2 AND reservation_id=$3 LIMIT 1",[s.tenantId,s.accountId,id])]);
    if(!q.rows[0]) return null; return {reservation:transitionReservation(q.rows[0]),approvedPosition:q.rows[0].approved_position,nowMs:ms(t.rows[0]?.now_ms)};
  }
  async function updateReservation(tx,s,next,expectedVersion) {
    const q=await tx.query("UPDATE public.fx_risk_reservations SET status=$5,version=version+1,consumed_position_id=CASE WHEN $5='CONSUMED' THEN $6 ELSE NULL END,updated_at=clock_timestamp() WHERE tenant_id=$1 AND account_id=$2 AND reservation_id=$3 AND version=$4 AND status='ACTIVE' RETURNING reservation_id,version",[s.tenantId,s.accountId,next.reservationId,expectedVersion,next.status,next.positionId??null]);
    const row=one(q,"Reservation CAS transition"); await tx.query("UPDATE public.fx_account_risk_state SET state_version=state_version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND account_id=$2",[s.tenantId,s.accountId]); await audit(tx,s,{reservationId:next.reservationId,operation:next.status==="EXPIRED"?"expire":next.status.toLowerCase(),previousState:"ACTIVE",nextState:next.status,previousVersion:expectedVersion,nextVersion:Number(row.version)}); return true;
  }
  async function findPaperPositionByReservation(tx,s,id) {
    const q=await tx.query("SELECT position_id,reservation_id,tenant_id,account_id,position_payload FROM public.fx_paper_positions WHERE tenant_id=$1 AND account_id=$2 AND reservation_id=$3 LIMIT 2",[s.tenantId,s.accountId,id]);
    if(q.rows.length>1) throw new Error("Duplicate paper positions violate reservation uniqueness."); return q.rows[0]?position(q.rows[0]):null;
  }
  async function createPaperPosition(tx,s,p) {
    const q=await tx.query("INSERT INTO public.fx_paper_positions (position_id,tenant_id,account_id,reservation_id,position_payload) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING position_id,reservation_id,tenant_id,account_id,position_payload",[p.positionId,s.tenantId,s.accountId,p.reservationId,JSON.stringify(p.positionPayload)]); return position(one(q,"Paper position insert"));
  }
  async function loadExpiredReservations(tx,s,limit) {
    const t=await tx.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms"); const nowMs=ms(t.rows[0]?.now_ms);
    const q=await tx.query("SELECT reservation_id,tenant_id,account_id,version,status,risk_amount::text AS risk_amount,currency_code,floor(extract(epoch FROM created_at)*1000)::bigint AS created_at_ms,floor(extract(epoch FROM expires_at)*1000)::bigint AS expires_at_ms,consumed_position_id,approved_position FROM public.fx_risk_reservations WHERE tenant_id=$1 AND account_id=$2 AND status='ACTIVE' AND expires_at<=to_timestamp($3::double precision/1000) ORDER BY expires_at,reservation_id LIMIT $4 FOR UPDATE",[s.tenantId,s.accountId,nowMs,limit]);
    return {nowMs,reservations:q.rows.map(transitionReservation)};
  }
  const common={transactionRunner:base.transactionRunner,findIdempotencyRecord,persistIdempotencyRecord};
  return Object.freeze({
    reserve:input=>{ const {request,...command}=input??{}; let approvedTerms; return runFxRiskReservationAdmissionCommand({...command,...common,expireActiveReservations,loadAdmissionInput:(tx,s)=>loadAdmissionInput(tx,s,request,p=>{approvedTerms=p.approvedPosition;}),createReservation:(tx,s,a)=>createReservation(tx,s,a,approvedTerms)}); },
    consume:input=>runFxRiskReservationConsumeCommand({...input,...common,loadReservation,findPaperPositionByReservation,createPaperPosition,updateReservation}),
    release:input=>runFxRiskReservationReleaseCommand({...input,...common,loadReservation,updateReservation}),
    expire:input=>runFxRiskReservationExpiryWorker({...input,...common,loadExpiredReservations,updateReservation}),
    close:()=>base.close()
  });
}
