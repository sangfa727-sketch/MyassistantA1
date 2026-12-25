import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Pool } from "@neondatabase/serverless";
import { createNeonFxReservationDomainAdapter } from "../../../lib/math-foundation/adapters/neon/fx-reservation-adapter.mjs";

const connectionString=process.env.FX_DATABASE_URL;
if(!connectionString) throw new Error("FX_DATABASE_URL is required.");
const {scope,request,key}=JSON.parse(process.env.FX_PROCESS_RECOVERY_COMMAND??"null");
if(!scope?.tenantId||!scope?.accountId||!request||!key) throw new Error("Invalid process-recovery command.");
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const loadAdmissionPolicy=async()=>({
  accountCurrency:"USD",riskAmountsCurrency:"USD",
  riskGate:{status:"clear",allowNewTrades:true},
  proposedRiskAmount:"10",maxAggregateRiskAmount:"100",maxOpenPositions:10,
  maxSnapshotAgeMs:10000,
  approvedPosition:{symbol:"EURUSD",direction:"long",quantity:"1000",entryPrice:"1.10000",stopPrice:"1.09000",targetPrice:"1.12000"}
});
const command={...scope,idempotencyKey:key,requestDigest:digest(request),request};
const mode=process.argv[2];

if(mode==="commit-loss"){
  const realPool=new Pool({connectionString,max:4});
  let loseNextCommit=true;
  const faultPool={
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
  const adapter=createNeonFxReservationDomainAdapter({connectionString,pool:faultPool,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  let observed=false;
  try {
    await adapter.reserve(command);
  } catch(error) {
    if(error?.code!=="ECONNRESET") throw error;
    observed=true;
  } finally {
    await adapter.close();
    await faultPool.end();
  }
  assert.equal(observed,true,"first process must observe the simulated post-commit transport loss");
} else if(mode==="recover"){
  const adapter=createNeonFxReservationDomainAdapter({connectionString,max:4,maxAttempts:5,reservationTtlMs:30000,loadAdmissionPolicy});
  try {
    const result=await adapter.reserve(command);
    assert.equal(result.decision,"replay","fresh OS process must recover the durable idempotency outcome");
  } finally {
    await adapter.close();
  }
} else {
  throw new Error("Unknown process-recovery mode.");
}
