import test from "node:test";
import assert from "node:assert/strict";
import { appendAuthenticatedExternalEffectEvidence, validateExternalEffectEvidenceLedgerAdapter } from "../lib/work-assistant/external-effect-evidence-ledger-port.mjs";

const now = "2026-12-30T11:00:00Z";
const observation = {
  version:1, executionId:"exec-1", actorId:"actor-1", tenantId:"tenant-1",
  operationId:"provider-op-1", payloadDigest:"a".repeat(64), idempotencyKey:"tenant-1:exec-1",
  status:"not_started", sourceId:"provider-1", evidenceId:"evidence-1",
  observedAt:"2026-12-30T10:59:00Z", checkedAt:"2026-12-30T10:59:30Z"
};
const expected = {
  executionId:observation.executionId, actorId:observation.actorId, tenantId:observation.tenantId,
  operationId:observation.operationId, payloadDigest:observation.payloadDigest,
  idempotencyKey:observation.idempotencyKey
};
const authentication = {
  algorithm:"Ed25519", sourceId:"provider-1", keyId:"provider-key-2026",
  payloadSha256:"b".repeat(64), verifiedAt:now
};
function command(overrides = {}) {
  return {version:1, observation, authentication, expected, now, ...overrides};
}
function storedRecord(request) { return {...request}; }

test("validates adapter without invoking append", () => {
  let calls = 0;
  const adapter = {version:1, async appendExternalEffectEvidence(){calls++;}};
  assert.equal(validateExternalEffectEvidenceLedgerAdapter(adapter).version,1);
  assert.equal(calls,0);
});

test("appends a verified, operation-bound evidence record exactly once", async () => {
  let calls = 0;
  const adapter = {version:1, async appendExternalEffectEvidence(request) {
    calls++;
    assert.equal(Object.isFrozen(request),true);
    return {version:1,status:"appended",evidenceKey:request.evidenceKey,
      tenantId:request.tenantId,executionId:request.executionId,operationId:request.operationId,
      evidenceId:request.evidenceId,record:storedRecord(request)};
  }};
  const result = await appendAuthenticatedExternalEffectEvidence(adapter,command());
  assert.equal(calls,1);
  assert.equal(result.status,"appended");
  assert.equal(result.record.authentication.algorithm,"Ed25519");
  assert.equal(result.record.evidenceKey,result.evidenceKey);
});

test("same evidence identity can be acknowledged as an idempotent duplicate", async () => {
  const adapter = {version:1, async appendExternalEffectEvidence(request) {
    return {version:1,status:"duplicate",evidenceKey:request.evidenceKey,
      tenantId:request.tenantId,executionId:request.executionId,operationId:request.operationId,
      evidenceId:request.evidenceId,record:storedRecord(request)};
  }};
  const result = await appendAuthenticatedExternalEffectEvidence(adapter,command());
  assert.equal(result.status,"duplicate");
});

test("rejects mismatched source, stale evidence, and untrusted verification time before persistence", async () => {
  let calls = 0;
  const adapter = {version:1, async appendExternalEffectEvidence(){calls++;}};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command({
    authentication:{...authentication,sourceId:"other"}
  })),/source/);
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command({
    observation:{...observation,observedAt:"2026-12-30T10:00:00Z",checkedAt:"2026-12-30T10:00:00Z"}
  })),/stale/);
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command({
    authentication:{...authentication,verifiedAt:"2026-12-30T10:59:00Z"}
  })),/trusted verification time/);
  assert.equal(calls,0);
});

test("rejects hostile accessors without invoking them", async () => {
  let getterCalls = 0;
  const hostile = {...observation};
  Object.defineProperty(hostile,"evidenceId",{enumerable:true,get(){getterCalls++;throw new Error("getter");}});
  let appendCalls = 0;
  const adapter = {version:1,async appendExternalEffectEvidence(){appendCalls++;}};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command({observation:hostile})));
  assert.equal(getterCalls,0);
  assert.equal(appendCalls,0);
});

test("validates persisted result bindings and rejects adapter lies", async () => {
  const adapter = {version:1,async appendExternalEffectEvidence(request) {
    return {version:1,status:"appended",evidenceKey:"wrong",tenantId:request.tenantId,
      executionId:request.executionId,operationId:request.operationId,evidenceId:request.evidenceId,
      record:storedRecord(request)};
  }};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command()),/binding/);
});

test("rejects persisted observation tampering even when outer record bindings match", async () => {
  const adapter = {version:1,async appendExternalEffectEvidence(request) {
    const record = storedRecord(request);
    record.observation = {...request.observation,status:"completed"};
    return {version:1,status:"appended",evidenceKey:request.evidenceKey,
      tenantId:request.tenantId,executionId:request.executionId,operationId:request.operationId,
      evidenceId:request.evidenceId,record};
  }};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command()),/persisted observation does not match/);
});

test("propagates ambiguous adapter errors and never retries", async () => {
  let calls = 0;
  const adapter = {version:1,async appendExternalEffectEvidence(){calls++;throw new Error("connection lost");}};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command()),/connection lost/);
  assert.equal(calls,1);
});

test("rejects invalid evidence statuses and adapter accessors", async () => {
  let getterCalls = 0;
  const adapter = {version:1};
  Object.defineProperty(adapter,"appendExternalEffectEvidence",{get(){getterCalls++;return async()=>({});}});
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter,command()));
  assert.equal(getterCalls,0);
  let calls = 0;
  const validAdapter = {version:1,async appendExternalEffectEvidence(request) {
    calls++;
    return {version:1,status:"appended",evidenceKey:request.evidenceKey,tenantId:request.tenantId,
      executionId:request.executionId,operationId:request.operationId,evidenceId:request.evidenceId,
      record:storedRecord(request)};
  }};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(validAdapter,command({
    observation:{...observation,status:"invented"}
  })));
  assert.equal(calls,0);
});
