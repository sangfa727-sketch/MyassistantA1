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
const consumePayload=input.positionPayload;
const consumeRequest={reservationId:input.reservationId,positionId:input.positionId,positionPayload:consumePayload};
const consumeCommand={...scope,idempotencyKey:key,requestDigest:digest(consumeRequest),...consumeRequest,expectedVersion:input.expectedVersion};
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

if(mode==="commit-loss"){
  const pool=poolWithCommitResponseLoss();
  const adapter=createNeonFxReservationDomainAdapter({connectionString,pool,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  let observed=false;
  try {
    await adapter.reserve(reserveCommand);
  } catch(error) {
    if(error?.code!=="ECONNRESET") throw error;
    observed=true;
  } finally {
    await adapter.close();
    await pool.end();
  }
  assert.equal(observed,true,"first process must observe the simulated post-commit transport loss");
} else if(mode==="recover"){
  const adapter=createNeonFxReservationDomainAdapter({connectionString,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  try {
    const result=await adapter.reserve(reserveCommand);
    assert.equal(result.decision,"replay","fresh OS process must recover the durable idempotency outcome");
  } finally {
    await adapter.close();
  }
} else if(mode==="consume-commit-loss"){
  if(!input.reservationId||!input.positionId||!input.positionPayload||!Number.isSafeInteger(input.expectedVersion)) throw new Error("Invalid consume recovery command.");
  const pool=poolWithCommitResponseLoss();
  const adapter=createNeonFxReservationDomainAdapter({connectionString,pool,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  let observed=false;
  try {
    await adapter.consume(consumeCommand);
  } catch(error) {
    if(error?.code!=="ECONNRESET") throw error;
    observed=true;
  } finally {
    await adapter.close();
    await pool.end();
  }
  assert.equal(observed,true,"consume process must observe post-commit transport loss");
} else if(mode==="consume-recover"){
  if(!input.reservationId||!input.positionId||!input.positionPayload||!Number.isSafeInteger(input.expectedVersion)) throw new Error("Invalid consume recovery command.");
  const adapter=createNeonFxReservationDomainAdapter({connectionString,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  try {
    const result=await adapter.consume(consumeCommand);
    assert.equal(result.decision,"replay","fresh OS process must recover durable consume idempotency outcome");
  } finally {
    await adapter.close();
  }
} else {
  throw new Error("Unknown process-recovery mode.");
}
