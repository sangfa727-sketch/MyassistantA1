import test from "node:test";
import assert from "node:assert/strict";
import { coordinateTaskExecutionRecoveryWithEvidence } from "../lib/work-assistant/task-execution-evidence-recovery.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const digest = "e".repeat(64);
const now = "2026-12-30T10:10:00Z";
const retryAt = "2026-12-30T10:15:00Z";
const externalOperationId = "provider-op-123";

function expiredRecord() {
  let record = createTaskExecution({
    version: 1, executionId: "evidence-recovery-1", actorId: "actor-a", tenantId: "tenant-a",
    taskId: "task-a", capabilityId: "notes.read", effect: "read_only",
    resource: { type: "note", id: "note-a" }, payloadDigest: digest,
    idempotencyKey: "tenant-a:evidence-recovery-1", maxAttempts: 3,
    now: "2026-12-30T10:00:00Z"
  });
  record = transitionTaskExecution(record, {
    action: "claim", expectedRevision: 1, now: "2026-12-30T10:01:00Z",
    workerId: "worker-a", leaseExpiresAt: "2026-12-30T10:05:00Z"
  });
  return transitionTaskExecution(record, {
    action: "start", expectedRevision: 2, now: "2026-12-30T10:02:00Z", workerId: "worker-a"
  });
}

function observation(record, overrides = {}) {
  return {
    version: 1, executionId: record.executionId, actorId: record.actorId,
    tenantId: record.tenantId, operationId: externalOperationId,
    payloadDigest: record.payloadDigest, idempotencyKey: record.idempotencyKey,
    status: "not_started", sourceId: "trusted-dispatcher", evidenceId: "evidence-001",
    observedAt: "2026-12-30T10:09:00Z", checkedAt: "2026-12-30T10:09:30Z",
    ...overrides
  };
}

function adapterFor(record) {
  let current = record;
  let calls = 0;
  const operations = new Map();
  return {
    version: 1,
    get calls() { return calls; },
    get record() { return current; },
    async transitionExecution(request) {
      calls += 1;
      const prior = operations.get(request.operationId);
      if (prior) return { version:1, status:"duplicate", executionId:request.executionId,
        actorId:request.actorId, tenantId:request.tenantId, expectedRevision:request.expectedRevision,
        operationId:request.operationId, payloadDigest:request.payloadDigest,
        idempotencyKey:request.idempotencyKey, record:prior };
      if (current.revision !== request.expectedRevision) return { version:1, status:"revision_conflict",
        executionId:request.executionId, actorId:request.actorId, tenantId:request.tenantId,
        expectedRevision:request.expectedRevision, operationId:request.operationId,
        payloadDigest:request.payloadDigest, idempotencyKey:request.idempotencyKey, record:current };
      current = transitionTaskExecution(current, request.command);
      operations.set(request.operationId, current);
      return { version:1, status:"applied", executionId:request.executionId,
        actorId:request.actorId, tenantId:request.tenantId, expectedRevision:request.expectedRevision,
        operationId:request.operationId, payloadDigest:request.payloadDigest,
        idempotencyKey:request.idempotencyKey, record:current };
    }
  };
}

test("fresh exact-operation not_started evidence permits one durable recovery transition", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  const result = await coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId, observation:observation(record),
    retryAt, persistenceAdapter:adapter
  });
  assert.equal(result.evidence.status, "not_started");
  assert.equal(result.recovery.status, "recovered");
  assert.equal(adapter.calls, 1);
  assert.equal(adapter.record.status, "retry_wait");
});

test("not_accepted evidence also permits recovery when every binding matches", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  const result = await coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId,
    observation:observation(record, { status:"not_accepted" }),
    retryAt, persistenceAdapter:adapter
  });
  assert.equal(result.recovery.status, "recovered");
  assert.equal(adapter.calls, 1);
});

test("accepted, completed, and unknown evidence require reconciliation and never persist", async () => {
  for (const status of ["accepted", "completed", "unknown"]) {
    const record = expiredRecord();
    const adapter = adapterFor(record);
    const result = await coordinateTaskExecutionRecoveryWithEvidence({
      version:1, record, now, externalOperationId,
      observation:observation(record, { status }), retryAt, persistenceAdapter:adapter
    });
    assert.equal(result.recovery.assessment.decision, "reconciliation_required");
    assert.equal(adapter.calls, 0);
  }
});

test("operation, tenant, actor, execution, digest, and idempotency mismatches fail before persistence", async () => {
  const mutations = [
    { operationId:"different-operation" }, { tenantId:"other-tenant" },
    { actorId:"other-actor" }, { executionId:"other-execution" },
    { payloadDigest:"f".repeat(64) }, { idempotencyKey:"other-key" }
  ];
  for (const mutation of mutations) {
    const record = expiredRecord();
    const adapter = adapterFor(record);
    await assert.rejects(coordinateTaskExecutionRecoveryWithEvidence({
      version:1, record, now, externalOperationId,
      observation:observation(record, mutation), retryAt, persistenceAdapter:adapter
    }));
    assert.equal(adapter.calls, 0);
  }
});

test("wrong external operation ID and stale/future evidence fail closed", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  await assert.rejects(coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId:"wrong-operation",
    observation:observation(record), retryAt, persistenceAdapter:adapter
  }), /operationId does not match/);
  await assert.rejects(coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId,
    observation:observation(record, { observedAt:"2026-12-30T10:00:00Z", checkedAt:"2026-12-30T10:00:00Z" }),
    retryAt, persistenceAdapter:adapter
  }), /stale/);
  await assert.rejects(coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId,
    observation:observation(record, { checkedAt:"2026-12-30T10:11:00Z" }),
    retryAt, persistenceAdapter:adapter
  }), /future/);
  assert.equal(adapter.calls, 0);
});

test("caller-supplied external status cannot bypass validated evidence", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  await assert.rejects(coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId, observation:observation(record),
    observedEffectStatus:"not_started", retryAt, persistenceAdapter:adapter
  }), /unsupported field or accessor/);
  assert.equal(adapter.calls, 0);
});

test("hostile evidence getters are rejected without invocation", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  const hostile = observation(record);
  let invoked = false;
  Object.defineProperty(hostile, "status", { enumerable:true, get() { invoked=true; throw new Error("getter"); } });
  await assert.rejects(coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId, observation:hostile,
    retryAt, persistenceAdapter:adapter
  }));
  assert.equal(invoked, false);
  assert.equal(adapter.calls, 0);
});

test("hostile execution record accessors are rejected without invocation", async () => {
  const record = expiredRecord();
  let invoked = false;
  Object.defineProperty(record, "tenantId", {
    enumerable:true, configurable:true, get() { invoked=true; throw new Error("getter"); }
  });
  const adapter = adapterFor(expiredRecord());
  await assert.rejects(coordinateTaskExecutionRecoveryWithEvidence({
    version:1, record, now, externalOperationId,
    observation:observation(expiredRecord()), retryAt, persistenceAdapter:adapter
  }));
  assert.equal(invoked, false);
  assert.equal(adapter.calls, 0);
});
