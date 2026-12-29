import test from "node:test";
import assert from "node:assert/strict";
import { coordinateTaskExecutionRecovery } from "../lib/work-assistant/task-execution-recovery-coordinator.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const digest = "d".repeat(64);
const now = "2026-12-30T10:10:00Z";
const retryAt = "2026-12-30T10:15:00Z";

function expiredRecord() {
  let record = createTaskExecution({
    version: 1, executionId: "recovery-coordinator-1", actorId: "actor-a", tenantId: "tenant-a",
    taskId: "task-a", capabilityId: "notes.read", effect: "read_only",
    resource: { type: "note", id: "note-a" }, payloadDigest: digest,
    idempotencyKey: "tenant-a:recovery-coordinator-1", maxAttempts: 3,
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

function memoryAdapter(initialRecord) {
  let record = initialRecord;
  const operations = new Map();
  let calls = 0;
  return {
    get record() { return record; },
    get calls() { return calls; },
    version: 1,
    async transitionExecution(request) {
      calls += 1;
      const previous = operations.get(request.operationId);
      if (previous) return {
        version: 1, status: "duplicate", executionId: request.executionId,
        actorId: request.actorId, tenantId: request.tenantId,
        expectedRevision: request.expectedRevision, operationId: request.operationId,
        payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey,
        record: previous
      };
      if (record.revision !== request.expectedRevision) return {
        version: 1, status: "revision_conflict", executionId: request.executionId,
        actorId: request.actorId, tenantId: request.tenantId,
        expectedRevision: request.expectedRevision, operationId: request.operationId,
        payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey,
        record
      };
      record = transitionTaskExecution(record, request.command);
      operations.set(request.operationId, record);
      return {
        version: 1, status: "applied", executionId: request.executionId,
        actorId: request.actorId, tenantId: request.tenantId,
        expectedRevision: request.expectedRevision, operationId: request.operationId,
        payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey,
        record
      };
    }
  };
}

test("recovery coordinator persists safe expired-lease transition exactly once", async () => {
  const record = expiredRecord();
  const adapter = memoryAdapter(record);
  const result = await coordinateTaskExecutionRecovery({
    version: 1, record, now, observedEffectStatus: "not_started", retryAt,
    persistenceAdapter: adapter
  });
  assert.equal(result.status, "recovered");
  assert.equal(result.assessment.decision, "reclaim_expired_lease");
  assert.equal(result.persistence.status, "applied");
  assert.equal(adapter.calls, 1);
  assert.equal(adapter.record.status, "retry_wait");
  assert.equal(adapter.record.revision, record.revision + 1);
  assert.equal(adapter.record.idempotencyKey, record.idempotencyKey);
});

test("recovery coordinator returns same-operation duplicate as recovered", async () => {
  const record = expiredRecord();
  const adapter = memoryAdapter(record);
  const input = { version: 1, record, now, observedEffectStatus: "not_accepted", retryAt, persistenceAdapter: adapter };
  const first = await coordinateTaskExecutionRecovery(input);
  const second = await coordinateTaskExecutionRecovery(input);
  assert.equal(first.operationId, second.operationId);
  assert.equal(second.status, "recovered");
  assert.equal(second.persistence.status, "duplicate");
  assert.equal(adapter.calls, 2);
});

test("ambiguous external outcome requires reconciliation and never calls persistence", async () => {
  const record = expiredRecord();
  const adapter = memoryAdapter(record);
  for (const observedEffectStatus of ["unknown", "accepted", "completed"]) {
    const result = await coordinateTaskExecutionRecovery({
      version: 1, record, now, observedEffectStatus, retryAt, persistenceAdapter: adapter
    });
    assert.equal(result.status, "not_required");
    assert.equal(result.assessment.decision, "reconciliation_required");
  }
  assert.equal(adapter.calls, 0);
});

test("active lease and terminal execution do not call persistence", async () => {
  const record = expiredRecord();
  const adapter = memoryAdapter(record);
  const active = await coordinateTaskExecutionRecovery({
    version: 1, record, now: "2026-12-30T10:04:00Z",
    observedEffectStatus: "not_started", retryAt, persistenceAdapter: adapter
  });
  assert.equal(active.assessment.decision, "lease_active");
  assert.equal(active.status, "not_required");
  assert.equal(adapter.calls, 0);
});

test("safe recovery is blocked when durable persistence adapter is absent", async () => {
  const result = await coordinateTaskExecutionRecovery({
    version: 1, record: expiredRecord(), now,
    observedEffectStatus: "not_started", retryAt
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.reason, "task_execution_persistence_adapter_required");
});

test("revision conflict is surfaced and never dispatched or retried", async () => {
  const record = expiredRecord();
  const adapter = memoryAdapter({ ...record, revision: record.revision + 1 });
  const result = await coordinateTaskExecutionRecovery({
    version: 1, record, now, observedEffectStatus: "not_started", retryAt,
    persistenceAdapter: adapter
  });
  assert.equal(result.status, "revision_conflict");
  assert.equal(adapter.calls, 1);
});

test("ambiguous adapter failure preserves stable reconciliation evidence and is not retried", async () => {
  const record = expiredRecord();
  let calls = 0;
  const adapter = { version: 1, async transitionExecution() { calls += 1; throw new Error("connection lost"); } };
  await assert.rejects(
    coordinateTaskExecutionRecovery({
      version: 1, record, now, observedEffectStatus: "not_started", retryAt,
      persistenceAdapter: adapter
    }),
    error => {
      assert.equal(error.name, "TaskExecutionRecoveryPersistenceError");
      assert.equal(error.recovery.executionId, record.executionId);
      assert.equal(error.recovery.tenantId, record.tenantId);
      assert.equal(error.recovery.payloadDigest, record.payloadDigest);
      assert.equal(error.recovery.idempotencyKey, record.idempotencyKey);
      assert.equal(error.recovery.operationId, record.executionId + ":recovery:" + record.revision);
      return true;
    }
  );
  assert.equal(calls, 1);
});

test("hostile input accessors are rejected without invoking getters", async () => {
  let invoked = false;
  const input = {
    version: 1, record: expiredRecord(), now,
    observedEffectStatus: "not_started", retryAt
  };
  Object.defineProperty(input, "unexpected", {
    enumerable: true, get() { invoked = true; throw new Error("getter executed"); }
  });
  await assert.rejects(coordinateTaskExecutionRecovery(input), /unsupported field or accessor/);
  assert.equal(invoked, false);
});
