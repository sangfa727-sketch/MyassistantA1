import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  createEd25519AuthenticatedExternalEffectEvidenceAdapter,
  verifyEd25519ExternalEffectEvidence
} from "../lib/work-assistant/ed25519-authenticated-external-effect-evidence.mjs";
import { coordinateTaskExecutionRecoveryFromEvidenceAdapter } from "../lib/work-assistant/external-effect-evidence-adapter-port.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const now = "2026-12-30T10:10:00Z";
const digest = "e".repeat(64);
const sourceId = "provider-a";
const keyId = "provider-a-2026-01";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const trustedKeys = [{
  sourceId, keyId, algorithm:"Ed25519",
  publicKeyPem:publicKey.export({type:"spki",format:"pem"}), enabled:true
}];

function expiredRecord() {
  let record = createTaskExecution({
    version:1, executionId:"signed-evidence-exec", actorId:"actor-a", tenantId:"tenant-a",
    taskId:"task-a", capabilityId:"notes.read", effect:"read_only",
    resource:{type:"note",id:"note-a"}, payloadDigest:digest,
    idempotencyKey:"tenant-a:signed-evidence-exec", maxAttempts:3,
    now:"2026-12-30T10:00:00Z"
  });
  record = transitionTaskExecution(record, {
    action:"claim", expectedRevision:1, now:"2026-12-30T10:01:00Z",
    workerId:"worker-a", leaseExpiresAt:"2026-12-30T10:05:00Z"
  });
  return transitionTaskExecution(record, {
    action:"start", expectedRevision:2, now:"2026-12-30T10:02:00Z", workerId:"worker-a"
  });
}

function signedEnvelope(request, overrides = {}) {
  const observation = {
    version:1, executionId:request.executionId, actorId:request.actorId,
    tenantId:request.tenantId, operationId:request.operationId,
    payloadDigest:request.payloadDigest, idempotencyKey:request.idempotencyKey,
    status:"not_started", sourceId, evidenceId:"signed-evidence-1",
    observedAt:"2026-12-30T10:09:00Z", checkedAt:"2026-12-30T10:09:30Z",
    ...overrides
  };
  const payload = JSON.stringify({version:1,sourceId,keyId,observation});
  return {
    version:1, sourceId, keyId, algorithm:"Ed25519", payload,
    signature:sign(null,Buffer.from(payload,"utf8"),privateKey).toString("base64url")
  };
}

function expected(record, operationId = "provider-operation-1") {
  return {
    executionId:record.executionId, actorId:record.actorId, tenantId:record.tenantId,
    operationId, payloadDigest:record.payloadDigest,
    idempotencyKey:record.idempotencyKey, now
  };
}

test("verifies exact signed payload and returns immutable authentication provenance", () => {
  const record = expiredRecord();
  const envelope = signedEnvelope({
    executionId:record.executionId, actorId:record.actorId, tenantId:record.tenantId,
    operationId:"provider-operation-1", payloadDigest:digest,
    idempotencyKey:record.idempotencyKey
  });
  const result = verifyEd25519ExternalEffectEvidence(envelope, expected(record), trustedKeys);
  assert.equal(result.observation.status,"not_started");
  assert.equal(result.authentication.algorithm,"Ed25519");
  assert.equal(result.authentication.sourceId,sourceId);
  assert.equal(result.authentication.keyId,keyId);
  assert.equal(result.authentication.payloadSha256.length,64);
  assert.equal(result.authentication.verifiedAt,now);
  assert.equal(Object.isFrozen(result),true);
  assert.equal(Object.isFrozen(result.authentication),true);
});

test("tampered payload and signature fail cryptographic verification", () => {
  const record = expiredRecord();
  const envelope = signedEnvelope({
    executionId:record.executionId, actorId:record.actorId, tenantId:record.tenantId,
    operationId:"provider-operation-1", payloadDigest:digest,
    idempotencyKey:record.idempotencyKey
  });
  const tampered = {...envelope,payload:envelope.payload.replace("not_started","completed")};
  assert.throws(() => verifyEd25519ExternalEffectEvidence(tampered,expected(record),trustedKeys),/signature verification failed/);
  const badSignature = {...envelope,signature:"A".repeat(86)};
  assert.throws(() => verifyEd25519ExternalEffectEvidence(badSignature,expected(record),trustedKeys),/signature verification failed/);
});

test("unknown source/key and algorithm are rejected before trusting payload", () => {
  const record = expiredRecord();
  const envelope = signedEnvelope({
    executionId:record.executionId, actorId:record.actorId, tenantId:record.tenantId,
    operationId:"provider-operation-1", payloadDigest:digest,
    idempotencyKey:record.idempotencyKey
  });
  assert.throws(() => verifyEd25519ExternalEffectEvidence({...envelope,keyId:"unknown"},expected(record),trustedKeys),/not allow-listed/);
  assert.throws(() => verifyEd25519ExternalEffectEvidence({...envelope,sourceId:"unknown"},expected(record),trustedKeys),/not allow-listed/);
  assert.throws(() => verifyEd25519ExternalEffectEvidence({...envelope,algorithm:"RS256"},expected(record),trustedKeys),/must be Ed25519/);
});

test("signed identity and operation bindings must match the exact execution", () => {
  const record = expiredRecord();
  const envelope = signedEnvelope({
    executionId:record.executionId, actorId:record.actorId, tenantId:"other-tenant",
    operationId:"provider-operation-1", payloadDigest:digest,
    idempotencyKey:record.idempotencyKey
  });
  assert.throws(() => verifyEd25519ExternalEffectEvidence(envelope,expected(record),trustedKeys),/tenantId does not match/);
  const wrongOperation = signedEnvelope({
    executionId:record.executionId, actorId:record.actorId, tenantId:record.tenantId,
    operationId:"different-operation", payloadDigest:digest,
    idempotencyKey:record.idempotencyKey
  });
  assert.throws(() => verifyEd25519ExternalEffectEvidence(wrongOperation,expected(record),trustedKeys),/operationId does not match/);
});

test("invalid freshness and source binding are rejected after signature verification", () => {
  const record = expiredRecord();
  const stale = signedEnvelope({
    executionId:record.executionId, actorId:record.actorId, tenantId:record.tenantId,
    operationId:"provider-operation-1", payloadDigest:digest,
    idempotencyKey:record.idempotencyKey
  },{observedAt:"2026-12-30T10:00:00Z",checkedAt:"2026-12-30T10:00:00Z"});
  assert.throws(() => verifyEd25519ExternalEffectEvidence(stale,expected(record),trustedKeys),/stale/);
  const otherSource = signedEnvelope({
    executionId:record.executionId, actorId:record.actorId, tenantId:record.tenantId,
    operationId:"provider-operation-1", payloadDigest:digest,
    idempotencyKey:record.idempotencyKey
  });
  const parsed = JSON.parse(otherSource.payload);
  parsed.observation.sourceId = "forged-source";
  otherSource.payload = JSON.stringify(parsed);
  otherSource.signature = sign(null,Buffer.from(otherSource.payload),privateKey).toString("base64url");
  assert.throws(() => verifyEd25519ExternalEffectEvidence(otherSource,expected(record),trustedKeys),/sourceId does not match/);
});

test("authenticated adapter composes with recovery port and persists only verified not_started evidence", async () => {
  const record = expiredRecord();
  let providerCalls = 0;
  const providerAdapter = {
    version:1,
    async readSignedObservation(request) {
      providerCalls += 1;
      return signedEnvelope(request);
    }
  };
  const authenticated = createEd25519AuthenticatedExternalEffectEvidenceAdapter({
    version:1,providerAdapter,trustedKeys
  });
  let persistenceCalls = 0;
  const persistenceAdapter = {
    version:1,
    async transitionExecution(request) {
      persistenceCalls += 1;
      const next = transitionTaskExecution(request.record,request.command);
      return {
        version:1,status:"applied",executionId:request.executionId,
        actorId:request.actorId,tenantId:request.tenantId,
        expectedRevision:request.expectedRevision,operationId:request.operationId,
        payloadDigest:request.payloadDigest,idempotencyKey:request.idempotencyKey,
        record:next
      };
    }
  };
  const result = await coordinateTaskExecutionRecoveryFromEvidenceAdapter({
    version:1,record,now,externalOperationId:"provider-operation-1",
    evidenceAdapter:authenticated,retryAt:"2026-12-30T10:15:00Z",persistenceAdapter
  });
  assert.equal(providerCalls,1);
  assert.equal(persistenceCalls,1);
  assert.equal(result.recovery.status,"recovered");
  assert.equal(result.authentication.algorithm,"Ed25519");
  assert.equal(result.authentication.sourceId,sourceId);
  assert.equal(result.authentication.keyId,keyId);
  assert.equal(result.authentication.payloadSha256.length,64);
  assert.equal(result.authentication.verifiedAt,now);
  assert.equal(Object.isFrozen(result.authentication),true);
});

test("authenticated adapter never persists for signed accepted/completed/unknown outcomes", async () => {
  for (const status of ["accepted","completed","unknown"]) {
    const record = expiredRecord();
    let providerCalls = 0, persistenceCalls = 0;
    const providerAdapter = {
      version:1,
      async readSignedObservation(request) {
        providerCalls += 1;
        return signedEnvelope(request,{status});
      }
    };
    const authenticated = createEd25519AuthenticatedExternalEffectEvidenceAdapter({
      version:1,providerAdapter,trustedKeys
    });
    const persistenceAdapter = {
      version:1,
      async transitionExecution() { persistenceCalls += 1; throw new Error("must not persist"); }
    };
    const result = await coordinateTaskExecutionRecoveryFromEvidenceAdapter({
      version:1,record,now,externalOperationId:"provider-operation-1",
      evidenceAdapter:authenticated,persistenceAdapter
    });
    assert.equal(result.recovery.assessment.decision,"reconciliation_required");
    assert.equal(providerCalls,1);
    assert.equal(persistenceCalls,0);
  }
});

test("rejects hostile envelope accessors and invalid trusted key configuration", () => {
  const record = expiredRecord();
  const envelope = signedEnvelope({
    executionId:record.executionId,actorId:record.actorId,tenantId:record.tenantId,
    operationId:"provider-operation-1",payloadDigest:digest,idempotencyKey:record.idempotencyKey
  });
  let getterCalls = 0;
  Object.defineProperty(envelope,"signature",{enumerable:true,get(){getterCalls++;throw new Error("getter");}});
  assert.throws(() => verifyEd25519ExternalEffectEvidence(envelope,expected(record),trustedKeys));
  assert.equal(getterCalls,0);
  assert.throws(() => createEd25519AuthenticatedExternalEffectEvidenceAdapter({
    version:1,providerAdapter:{version:1,async readSignedObservation(){}},
    trustedKeys:[{...trustedKeys[0],enabled:false}]
  }),/explicitly enabled/);
  assert.throws(() => createEd25519AuthenticatedExternalEffectEvidenceAdapter({
    version:1,providerAdapter:{version:1,async readSignedObservation(){}},
    trustedKeys:[{...trustedKeys[0],algorithm:"RS256"}]
  }),/must be Ed25519/);
});


test("validates every trusted-key array slot without invoking accessors", () => {
  const providerAdapter = {version:1,async readSignedObservation(){}};
  const secondKey = {...trustedKeys[0],keyId:"provider-a-2026-02"};
  const adapter = createEd25519AuthenticatedExternalEffectEvidenceAdapter({
    version:1,providerAdapter,trustedKeys:[trustedKeys[0],secondKey]
  });
  assert.equal(adapter.version,1);
  const sparse = [];
  sparse.length = 1;
  assert.throws(() => createEd25519AuthenticatedExternalEffectEvidenceAdapter({
    version:1,providerAdapter,trustedKeys:sparse
  }),/sparse entry/);
  let getterCalls = 0;
  const hostile = [];
  Object.defineProperty(hostile,"0",{enumerable:true,get(){getterCalls++;return trustedKeys[0];}});
  hostile.length = 1;
  assert.throws(() => createEd25519AuthenticatedExternalEffectEvidenceAdapter({
    version:1,providerAdapter,trustedKeys:hostile
  }),/accessor/);
  assert.equal(getterCalls,0);
});


test("invalid provider signature never reaches durable recovery persistence", async () => {
  const record = expiredRecord();
  let persistenceCalls = 0;
  const providerAdapter = {
    version:1,
    async readSignedObservation(request) {
      const envelope = signedEnvelope(request);
      return {...envelope,signature:"A".repeat(86)};
    }
  };
  const authenticated = createEd25519AuthenticatedExternalEffectEvidenceAdapter({
    version:1,providerAdapter,trustedKeys
  });
  const persistenceAdapter = {
    version:1,
    async transitionExecution() { persistenceCalls += 1; throw new Error("must not persist"); }
  };
  await assert.rejects(coordinateTaskExecutionRecoveryFromEvidenceAdapter({
    version:1,record,now,externalOperationId:"provider-operation-1",
    evidenceAdapter:authenticated,persistenceAdapter
  }),/signature verification failed/);
  assert.equal(persistenceCalls,0);
});
