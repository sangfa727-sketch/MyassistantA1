import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import { createNeonFxReservationDomainAdapter } from "../../../lib/math-foundation/adapters/neon/fx-reservation-adapter.mjs";

const connectionString=process.env.FX_DATABASE_URL;
if(!connectionString) throw new Error("FX_DATABASE_URL is required.");
const input=JSON.parse(process.env.FX_PROCESS_RECOVERY_COMMAND??"null");
const {scope,request,key}=input??{};
if(!scope?.tenantId||!scope?.accountId||!request||!key) throw new Error("Invalid process-recovery command.");
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const loadAdmissionPolicy=async()=>({
  accountCurrency:"USD",riskAmountsCurrency:"USD",
  riskGate:{status:"clear",allowNewTrades:true},
  proposedRiskAmount:"10",maxAggregateRiskAmount:"100",maxOpenPositions:10,
  maxSnapshotAgeMs:10000,
  approvedPosition:{symbol:"EURUSD",direction:"long",quantity:"1000",entryPrice:"1.10000",stopPrice:"1.09000",targetPrice:"1.12000"}
});
const reserveCommand={...scope,idempotencyKey:key,requestDigest:digest(request),request};
const consumeRequest={reservationId:input.reservationId,positionId:input.positionId,positionPayload:input.positionPayload};
const consumeCommand={...scope,idempotencyKey:key,requestDigest:digest(consumeRequest),...consumeRequest,expectedVersion:input.expectedVersion};
const releaseRequest={reservationId:input.reservationId};
const releaseCommand={...scope,idempotencyKey:key,requestDigest:digest(releaseRequest),...releaseRequest,expectedVersion:input.expectedVersion};
const expiryRequest={batchSize:input.batchSize};
const expiryCommand={...scope,idempotencyKey:key,requestDigest:digest(expiryRequest),...expiryRequest};
const mode=process.argv[2];

function poolWithCommitResponseLoss(){
  const realPool=new Pool({connectionString,max:4});
  let loseNextCommit=true;
  return {
    async connect(){
      const client=await realPool.connect();
      return {
        async query(sql,params){
          const result=await client.query(sql,params);
          if(loseNextCommit&&String(sql).trim().toUpperCase()==="COMMIT"){
            loseNextCommit=false;
            const error=new Error("Simulated lost COMMIT response after server commit.");
            error.code="ECONNRESET";
            throw error;
          }
          return result;
        },
        release:(...args)=>client.release(...args)
      };
    },
    end:()=>realPool.end()
  };
}
async function runWithCommitLoss(command, operation, label){
  const pool=poolWithCommitResponseLoss();
  const adapter=createNeonFxReservationDomainAdapter({connectionString,pool,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  let observed=false;
  try {
    await adapter[operation](command);
  } catch(error) {
    if(error?.code!=="ECONNRESET") throw error;
    observed=true;
  } finally {
    await adapter.close();
    await pool.end();
  }
  assert.equal(observed,true,label+" process must observe simulated post-commit transport loss");
}
async function recover(command, operation, label){
  const adapter=createNeonFxReservationDomainAdapter({connectionString,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  try {
    const result=await adapter[operation](command);
    assert.equal(result.decision,"replay","fresh OS process must recover durable "+label+" idempotency outcome");
  } finally {
    await adapter.close();
  }
}

if(mode==="commit-loss") await runWithCommitLoss(reserveCommand,"reserve","reserve");
else if(mode==="recover") await recover(reserveCommand,"reserve","reserve");
else if(mode==="consume-commit-loss"){
  if(!input.reservationId||!input.positionId||!input.positionPayload||!Number.isSafeInteger(input.expectedVersion)) throw new Error("Invalid consume recovery command.");
  await runWithCommitLoss(consumeCommand,"consume","consume");
} else if(mode==="consume-recover"){
  if(!input.reservationId||!input.positionId||!input.positionPayload||!Number.isSafeInteger(input.expectedVersion)) throw new Error("Invalid consume recovery command.");
  await recover(consumeCommand,"consume","consume");
} else if(mode==="release-commit-loss"){
  if(!input.reservationId||!Number.isSafeInteger(input.expectedVersion)) throw new Error("Invalid release recovery command.");
  await runWithCommitLoss(releaseCommand,"release","release");
} else if(mode==="release-recover"){
  if(!input.reservationId||!Number.isSafeInteger(input.expectedVersion)) throw new Error("Invalid release recovery command.");
  await recover(releaseCommand,"release","release");
} else if(mode==="expiry-commit-loss"){
  if(!Number.isSafeInteger(input.batchSize)||input.batchSize<1||input.batchSize>500) throw new Error("Invalid expiry recovery command.");
  await runWithCommitLoss(expiryCommand,"expire","expiry");
} else if(mode==="expiry-recover"){
  if(!Number.isSafeInteger(input.batchSize)||input.batchSize<1||input.batchSize>500) throw new Error("Invalid expiry recovery command.");
  await recover(expiryCommand,"expire","expiry");
} else throw new Error("Unknown process-recovery mode.");
