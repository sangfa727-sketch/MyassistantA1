import test from "node:test";
import assert from "node:assert/strict";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";
import { transitionTaskExecutionDurably, validateTaskExecutionPersistenceAdapter } from "../lib/work-assistant/task-execution-persistence-port.mjs";

const now = "2026-12-29T01:00:00Z";
const record = createTaskExecution({
  version: 1, executionId: "exec-1", actorId: "actor-1", tenantId: "tenant-1",
  taskId: "task-1", capabilityId: "notes.create", effect: "draft_write",
  resource: { type: "note", id: "note-1" }, payloadDigest: "a".repeat(64),
  idempotencyKey: "tenant-1:task-1:payload-a", maxAttempts: 3, now
});
const command = (overrides = {}) => ({
  version: 1, record, expectedRevision: 1, operationId: "transition-1",
  command: { action: "claim", expectedRevision: 1, now: "2026-12-29T01:01:00Z",
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z" }, ...overrides
});
function result(request, status = "applied", currentRecord) {
  return {
    version: 1, status, executionId: request.executionId, actorId: request.actorId,
    tenantId: request.tenantId, expectedRevision: request.expectedRevision,
    operationId: request.operationId, payloadDigest: request.payloadDigest,
    idempotencyKey: request.idempotencyKey, record: currentRecord
  };
}

test("validates adapter shape without invoking the operation", () => {
  let calls = 0;
  assert.deepEqual(validateTaskExecutionPersistenceAdapter({
    version: 1, async transitionExecution() { calls += 1; }
  }), { version: 1, supportedOperations: ["atomic_task_execution_transition"] });
  assert.equal(calls, 0);
});

test("persists one frozen, scoped request and validates the deterministic result", async () => {
  let calls = 0;
  const adapter = { version: 1, async transitionExecution(request) {
    calls += 1;
    assert.equal(Object.isFrozen(request), true);
    assert.equal(Object.isFrozen(request.record), true);
    assert.equal(Object.isFrozen(request.record.resource), true);
    assert.equal(Object.isFrozen(request.command), true);
    const next = transitionTaskExecution(request.record, request.command);
    return result(request, "applied", next);
  }};
  const outcome = await transitionTaskExecutionDurably(adapter, command());
  assert.equal(calls, 1);
  assert.equal(outcome.status, "applied");
  assert.equal(outcome.record.status, "claimed");
  assert.equal(outcome.record.revision, 2);
});

test("accepts only an exact same-operation duplicate state", async () => {
  const adapter = { version: 1, async transitionExecution(request) {
    const next = transitionTaskExecution(request.record, request.command);
    return result(request, "duplicate", next);
  }};
  const outcome = await transitionTaskExecutionDurably(adapter, command());
  assert.equal(outcome.status, "duplicate");
  assert.equal(outcome.record.workerId, "worker-a");
});

test("reports a newer scoped revision conflict without treating it as success", async () => {
  const newer = { ...record, revision: 2, updatedAt: "2026-12-29T01:01:00Z" };
  const adapter = { version: 1, async transitionExecution(request) {
    return result(request, "revision_conflict", newer);
  }};
  const outcome = await transitionTaskExecutionDurably(adapter, command());
  assert.equal(outcome.status, "revision_conflict");
  assert.equal(outcome.record.revision, 2);
});

test("rejects wrong result bindings and a fabricated applied record", async () => {
  const wrongBinding = { version: 1, async transitionExecution(request) {
    return { ...result(request, "applied", transitionTaskExecution(request.record, request.command)), tenantId: "other" };
  }};
  await assert.rejects(transitionTaskExecutionDurably(wrongBinding, command()), /binding/);
  const fabricated = { version: 1, async transitionExecution(request) {
    const next = transitionTaskExecution(request.record, request.command);
    return result(request, "applied", { ...next, status: "succeeded" });
  }};
  await assert.rejects(transitionTaskExecutionDurably(fabricated, command()), /deterministic transition/);
});

test("rejects malformed commands before adapter invocation", async () => {
  let calls = 0;
  const adapter = { version: 1, async transitionExecution() { calls += 1; } };
  await assert.rejects(transitionTaskExecutionDurably(adapter, command({
    command: { action: "claim", expectedRevision: 9, now: "2026-12-29T01:01:00Z" }
  })), /expectedRevision/);
  assert.equal(calls, 0);
});

test("propagates ambiguous adapter failures and never retries", async () => {
  let calls = 0;
  const failure = new Error("connection lost after commit");
  const adapter = { version: 1, async transitionExecution() { calls += 1; throw failure; } };
  await assert.rejects(transitionTaskExecutionDurably(adapter, command()), error => error === failure);
  assert.equal(calls, 1);
});

test("rejects accessors without invoking getters", async () => {
  let getterCalled = false;
  const hostile = command();
  Object.defineProperty(hostile, "operationId", { enumerable: true, get() { getterCalled = true; return "attacker"; } });
  let calls = 0;
  const adapter = { version: 1, async transitionExecution() { calls += 1; } };
  await assert.rejects(transitionTaskExecutionDurably(adapter, hostile), /accessor/);
  assert.equal(getterCalled, false);
  assert.equal(calls, 0);
});

test("source record remains unchanged", async () => {
  const before = structuredClone(record);
  const adapter = { version: 1, async transitionExecution(request) {
    return result(request, "applied", transitionTaskExecution(request.record, request.command));
  }};
  await transitionTaskExecutionDurably(adapter, command());
  assert.deepEqual(record, before);
});
