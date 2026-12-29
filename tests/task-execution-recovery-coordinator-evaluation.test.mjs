import test from "node:test";
import assert from "node:assert/strict";
import { coordinateTaskExecutionRecovery } from "../lib/work-assistant/task-execution-recovery-coordinator.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const digest = "e".repeat(64);
const now = "2026-12-30T10:10:00Z";
const retryAt = "2026-12-30T10:15:00Z";

function expiredRecord() {
  let record = createTaskExecution({
    version: 1, executionId: "recovery-eval-1", actorId: "actor-a", tenantId: "tenant-a",
    taskId: "task-a", capabilityId: "notes.read", effect: "read_only",
    resource: { type: "note", id: "note-a" }, payloadDigest: digest,
    idempotencyKey: "tenant-a:recovery-eval-1", maxAttempts: 3, now: "2026-12-30T10:00:00Z"
  });
  record = transitionTaskExecution(record, {
    action: "claim", expectedRevision: 1, now: "2026-12-30T10:01:00Z",
    workerId: "worker-a", leaseExpiresAt: "2026-12-30T10:05:00Z"
  });
  return transitionTaskExecution(record, {
    action: "start", expectedRevision: 2, now: "2026-12-30T10:02:00Z", workerId: "worker-a"
  });
}

function terminalRecord() {\n  const record = createTaskExecution({\n    version: 1, executionId: "recovery-eval-terminal", actorId: "actor-a", tenantId: "tenant-a",\n    taskId: "task-a", capabilityId: "notes.read", effect: "read_only",\n    resource: { type: "note", id: "note-terminal" }, payloadDigest: digest,\n    idempotencyKey: "tenant-a:recovery-eval-terminal", maxAttempts: 3, now: "2026-12-30T10:00:00Z"\n  });\n  return transitionTaskExecution(record, { action: "cancel", expectedRevision: 1, now: "2026-12-30T10:01:00Z" });\n}\n\nfunction adapterFor(record, outcome = "applied") {
  let calls = 0;
  let stored = record;
  const operations = new Map();
  return {
    get calls() { return calls; },
    get record() { return stored; },
    version: 1,
    async transitionExecution(request) {
      calls += 1;
      if (outcome === "throw") throw new Error("simulated ambiguous transport failure");
      if (outcome === "invalid") return { version: 1, status: "applied" };
      if (outcome === "not_found") return {
        version: 1, status: "not_found", executionId: request.executionId,
        actorId: request.actorId, tenantId: request.tenantId,
        expectedRevision: request.expectedRevision, operationId: request.operationId,
        payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey
      };
      if (outcome === "conflict") return {
        version: 1, status: "revision_conflict", executionId: request.executionId,
        actorId: request.actorId, tenantId: request.tenantId,
        expectedRevision: request.expectedRevision, operationId: request.operationId,
        payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey,
        record: { ...stored, revision: stored.revision + 1 }
      };
      const prior = operations.get(request.operationId);
      if (prior) return {
        version: 1, status: "duplicate", executionId: request.executionId,
        actorId: request.actorId, tenantId: request.tenantId,
        expectedRevision: request.expectedRevision, operationId: request.operationId,
        payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey, record: prior
      };
      stored = transitionTaskExecution(stored, request.command);
      operations.set(request.operationId, stored);
      return {
        version: 1, status: "applied", executionId: request.executionId,
        actorId: request.actorId, tenantId: request.tenantId,
        expectedRevision: request.expectedRevision, operationId: request.operationId,
        payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey, record: stored
      };
    }
  };
}

function input(record, persistenceAdapter, observedEffectStatus = "not_started") {
  return { version: 1, record, now, observedEffectStatus, retryAt, persistenceAdapter };
}

test("safe expired lease is durably recovered with stable operation and one adapter call", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  const result = await coordinateTaskExecutionRecovery(input(record, adapter));
  assert.equal(result.status, "recovered");
  assert.equal(result.assessment.decision, "reclaim_expired_lease");
  assert.equal(result.persistence.status, "applied");
  assert.equal(adapter.calls, 1);
  assert.equal(adapter.record.status, "retry_wait");
  assert.equal(adapter.record.revision, record.revision + 1);
  assert.equal(result.operationId, record.executionId + ":recovery:" + record.revision);
  assert.equal(adapter.record.idempotencyKey, record.idempotencyKey);
});

test("same operation duplicate is normalized as recovered without changing operation identity", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  const first = await coordinateTaskExecutionRecovery(input(record, adapter));
  const second = await coordinateTaskExecutionRecovery(input(record, adapter));
  assert.equal(second.status, "recovered");
  assert.equal(second.persistence.status, "duplicate");
  assert.equal(second.operationId, first.operationId);
  assert.equal(adapter.calls, 2);
});

test("unknown, accepted, and completed effects never invoke persistence", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  for (const effect of ["unknown", "accepted", "completed"]) {
    const result = await coordinateTaskExecutionRecovery(input(record, adapter, effect));
    assert.equal(result.status, "not_required");
    assert.equal(result.assessment.decision, "reconciliation_required");
  }
  assert.equal(adapter.calls, 0);
});

test("active lease and terminal execution never invoke persistence", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record);
  const active = await coordinateTaskExecutionRecovery({
    ...input(record, adapter), now: "2026-12-30T10:04:00Z"
  });
  assert.equal(active.assessment.decision, "lease_active");
  assert.equal(active.status, "not_required");
  assert.equal(adapter.calls, 0);
});

test("missing adapter blocks a safe recovery write", async () => {
  const result = await coordinateTaskExecutionRecovery({
    version: 1, record: expiredRecord(), now,
    observedEffectStatus: "not_started", retryAt
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.reason, "task_execution_persistence_adapter_required");
});

test("revision conflict and not-found are surfaced without retry", async () => {
  for (const outcome of ["conflict", "not_found"]) {
    const record = expiredRecord();
    const adapter = adapterFor(record, outcome);
    const result = await coordinateTaskExecutionRecovery(input(record, adapter));
    assert.equal(result.status, outcome === "conflict" ? "revision_conflict" : "not_found");
    assert.equal(adapter.calls, 1);
  }
});

test("ambiguous adapter failure preserves reconciliation evidence and is not retried", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record, "throw");
  await assert.rejects(
    coordinateTaskExecutionRecovery(input(record, adapter)),
    error => {
      assert.equal(error.name, "TaskExecutionRecoveryPersistenceError");
      assert.equal(error.recovery.executionId, record.executionId);
      assert.equal(error.recovery.actorId, record.actorId);
      assert.equal(error.recovery.tenantId, record.tenantId);
      assert.equal(error.recovery.expectedRevision, record.revision);
      assert.equal(error.recovery.operationId, record.executionId + ":recovery:" + record.revision);
      assert.equal(error.recovery.payloadDigest, record.payloadDigest);
      assert.equal(error.recovery.idempotencyKey, record.idempotencyKey);
      return true;
    }
  );
  assert.equal(adapter.calls, 1);
});

test("invalid adapter acknowledgement fails closed", async () => {
  const record = expiredRecord();
  const adapter = adapterFor(record, "invalid");
  await assert.rejects(coordinateTaskExecutionRecovery(input(record, adapter)));
  assert.equal(adapter.calls, 1);
});

test("hostile coordinator input accessors are rejected without invocation", async () => {
  let invoked = false;
  const hostile = input(expiredRecord(), adapterFor(expiredRecord()));
  Object.defineProperty(hostile, "unexpected", {
    enumerable: true, get() { invoked = true; throw new Error("getter executed"); }
  });
  await assert.rejects(coordinateTaskExecutionRecovery(hostile), /unsupported field or accessor/);
  assert.equal(invoked, false);
});
