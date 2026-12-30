import test from "node:test";
import assert from "node:assert/strict";
import {
  coordinateTaskExecutionRecoveryFromEvidenceAdapter,
  validateExternalEffectEvidenceAdapter
} from "../lib/work-assistant/external-effect-evidence-adapter-port.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const now = "2026-12-30T10:10:00Z";
const digest = "e".repeat(64);
function expiredRecord() {
  let record = createTaskExecution({
    version:1, executionId:"adapter-exec-1", actorId:"actor-a", tenantId:"tenant-a",
    taskId:"task-a", capabilityId:"notes.read", effect:"read_only",
    resource:{ type:"note", id:"note-a" }, payloadDigest:digest,
    idempotencyKey:"tenant-a:adapter-exec-1", maxAttempts:3, now:"2026-12-30T10:00:00Z"
  });
  record = transitionTaskExecution(record, {
    action:"claim", expectedRevision:1, now:"2026-12-30T10:01:00Z",
    workerId:"worker-a", leaseExpiresAt:"2026-12-30T10:05:00Z"
  });
  return transitionTaskExecution(record, {
    action:"start", expectedRevision:2, now:"2026-12-30T10:02:00Z", workerId:"worker-a"
  });
}
function observation(request, overrides = {}) {
  return {
    version:1, executionId:request.executionId, actorId:request.actorId, tenantId:request.tenantId,
    operationId:request.operationId, payloadDigest:request.payloadDigest,
    idempotencyKey:request.idempotencyKey, status:"not_started",
    sourceId:"trusted-dispatcher", evidenceId:"evidence-1",
    observedAt:"2026-12-30T10:09:00Z", checkedAt:"2026-12-30T10:09:30Z", ...overrides
  };
}
function adapterFor(overrides = {}) {
  let calls = 0;
  let captured;
  return {
    adapter:{ version:1, async observeExternalEffect(request) {
      calls += 1; captured = request;
      return observation(request, overrides);
    }},
    get calls(){ return calls; },
    get captured(){ return captured; }
  };
}
function persistenceAdapter() {
  let calls = 0;
  return {
    version:1,
    get calls(){ return calls; },
    async transitionExecution(request) {
      calls += 1;
      const next = transitionTaskExecution(request.record, request.command);
      return {
        version:1, status:"applied", executionId:request.executionId, actorId:request.actorId,
        tenantId:request.tenantId, expectedRevision:request.expectedRevision,
        operationId:request.operationId, payloadDigest:request.payloadDigest,
        idempotencyKey:request.idempotencyKey, record:next
      };
    }
  };
}

test("validates adapter shape without invoking provider observation", () => {
  const source = adapterFor();
  assert.deepEqual(validateExternalEffectEvidenceAdapter(source.adapter), {
    version:1, supportedOperations:["observe_external_effect"]
  });
  assert.equal(source.calls, 0);
});
test("requests one exact operation observation and recovers only after validation", async () => {
  const record = expiredRecord(), source = adapterFor(), persistence = persistenceAdapter();
  const result = await coordinateTaskExecutionRecoveryFromEvidenceAdapter({
    version:1, record, now, externalOperationId:"provider-op-1",
    evidenceAdapter:source.adapter, retryAt:"2026-12-30T10:15:00Z",
    persistenceAdapter:persistence
  });
  assert.equal(source.calls, 1);
  assert.equal(Object.isFrozen(source.captured), true);
  assert.equal(source.captured.executionId, record.executionId);
  assert.equal(source.captured.actorId, record.actorId);
  assert.equal(source.captured.tenantId, record.tenantId);
  assert.equal(source.captured.operationId, "provider-op-1");
  assert.equal(source.captured.payloadDigest, digest);
  assert.equal(result.recovery.status, "recovered");
  assert.equal(persistence.calls, 1);
});
test("accepted, completed, and unknown observations never persist recovery", async () => {
  for (const status of ["accepted","completed","unknown"]) {
    const source = adapterFor({status}), persistence = persistenceAdapter();
    const result = await coordinateTaskExecutionRecoveryFromEvidenceAdapter({
      version:1, record:expiredRecord(), now, externalOperationId:"provider-op-1",
      evidenceAdapter:source.adapter, persistenceAdapter:persistence
    });
    assert.equal(source.calls, 1);
    assert.equal(result.recovery.assessment.decision, "reconciliation_required");
    assert.equal(persistence.calls, 0);
  }
});
test("mismatched or stale provider evidence fails closed before persistence", async () => {
  for (const overrides of [
    {tenantId:"other-tenant"},
    {operationId:"other-operation"},
    {status:"not_started", observedAt:"2026-12-30T10:00:00Z", checkedAt:"2026-12-30T10:00:00Z"}
  ]) {
    const source = adapterFor(overrides), persistence = persistenceAdapter();
    await assert.rejects(coordinateTaskExecutionRecoveryFromEvidenceAdapter({
      version:1, record:expiredRecord(), now, externalOperationId:"provider-op-1",
      evidenceAdapter:source.adapter, persistenceAdapter:persistence
    }));
    assert.equal(source.calls, 1);
    assert.equal(persistence.calls, 0);
  }
});
test("provider adapter errors propagate and are never retried", async () => {
  let calls = 0;
  const failure = new Error("provider timeout");
  const adapter = {version:1, async observeExternalEffect(){ calls += 1; throw failure; }};
  await assert.rejects(coordinateTaskExecutionRecoveryFromEvidenceAdapter({
    version:1, record:expiredRecord(), now, externalOperationId:"provider-op-1",
    evidenceAdapter:adapter
  }), error => error === failure);
  assert.equal(calls, 1);
});
test("rejects malformed adapter versions, extra fields, and accessors before invocation", async () => {
  let calls = 0;
  for (const adapter of [
    {version:2, async observeExternalEffect(){calls++;}},
    {version:1, extra:true, async observeExternalEffect(){calls++;}}
  ]) {
    assert.throws(() => validateExternalEffectEvidenceAdapter(adapter));
  }
  const hostile = {version:1, async observeExternalEffect(){calls++;}};
  Object.defineProperty(hostile, "observeExternalEffect", {enumerable:true, get(){calls++; return () => null;}});
  assert.throws(() => validateExternalEffectEvidenceAdapter(hostile));
  assert.equal(calls, 0);
});
test("rejects observation accessors without invoking getters or persistence", async () => {
  let getterCalls = 0;
  const adapter = {version:1, async observeExternalEffect(request) {
    const result = observation(request);
    Object.defineProperty(result, "status", {enumerable:true, get(){getterCalls++; throw new Error("getter");}});
    return result;
  }};
  const persistence = persistenceAdapter();
  await assert.rejects(coordinateTaskExecutionRecoveryFromEvidenceAdapter({
    version:1, record:expiredRecord(), now, externalOperationId:"provider-op-1",
    evidenceAdapter:adapter, persistenceAdapter:persistence
  }));
  assert.equal(getterCalls, 0);
  assert.equal(persistence.calls, 0);
});
test("rejects caller-supplied observations and unknown input fields", async () => {
  let calls = 0;
  const adapter = {version:1, async observeExternalEffect(request){calls++; return observation(request);}};
  await assert.rejects(coordinateTaskExecutionRecoveryFromEvidenceAdapter({
    version:1, record:expiredRecord(), now, externalOperationId:"provider-op-1",
    evidenceAdapter:adapter, observation:observation({executionId:"x"})
  }));
  assert.equal(calls, 0);
});
