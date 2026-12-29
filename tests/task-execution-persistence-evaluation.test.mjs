import test from "node:test";
import assert from "node:assert/strict";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";
import { transitionTaskExecutionDurably } from "../lib/work-assistant/task-execution-persistence-port.mjs";

const baseRecord = () => createTaskExecution({
  version: 1, executionId: "eval-exec-1", actorId: "eval-actor-1", tenantId: "eval-tenant-1",
  taskId: "eval-task-1", capabilityId: "notes.create", effect: "draft_write",
  resource: { type: "note", id: "eval-note-1" }, payloadDigest: "b".repeat(64),
  idempotencyKey: "eval-tenant-1:eval-task-1:payload-b", maxAttempts: 3,
  now: "2026-12-29T01:00:00Z"
});
const commandInput = (overrides = {}) => {
  const record = baseRecord();
  return {
    version: 1, record, expectedRevision: 1, operationId: "eval-transition-1",
    command: { action: "claim", expectedRevision: 1, now: "2026-12-29T01:01:00Z",
      workerId: "eval-worker-1", leaseExpiresAt: "2026-12-29T01:05:00Z" },
    ...overrides
  };
};
const envelope = (request, status, record) => ({
  version: 1, status, executionId: request.executionId, actorId: request.actorId,
  tenantId: request.tenantId, expectedRevision: request.expectedRevision,
  operationId: request.operationId, payloadDigest: request.payloadDigest,
  idempotencyKey: request.idempotencyKey, record
});

export const taskExecutionPersistenceEvaluationSuite = {
  id: "work-assistant.task-execution-persistence",
  version: "1.0.0",
  cases: [
    { id: "applied-exact-transition" },
    { id: "same-operation-duplicate" },
    { id: "newer-scoped-revision-conflict" },
    { id: "not-found-null-record" },
    { id: "reject-cross-tenant-result-binding" },
    { id: "reject-fabricated-transition-record" },
    { id: "invalid-command-never-reaches-adapter" },
    { id: "ambiguous-error-is-not-retried" },
    { id: "reject-accessor-without-getter-execution" }
  ]
};

const evaluators = {
  async "applied-exact-transition"() {
    let calls = 0;
    const adapter = { version: 1, async transitionExecution(request) {
      calls += 1;
      return envelope(request, "applied", transitionTaskExecution(request.record, request.command));
    }};
    const result = await transitionTaskExecutionDurably(adapter, commandInput());
    assert.equal(calls, 1);
    assert.equal(result.status, "applied");
    assert.equal(result.record.status, "claimed");
    assert.equal(result.record.revision, 2);
  },
  async "same-operation-duplicate"() {
    const adapter = { version: 1, async transitionExecution(request) {
      return envelope(request, "duplicate", transitionTaskExecution(request.record, request.command));
    }};
    const result = await transitionTaskExecutionDurably(adapter, commandInput());
    assert.equal(result.status, "duplicate");
    assert.equal(result.record.workerId, "eval-worker-1");
  },
  async "newer-scoped-revision-conflict"() {
    const current = { ...baseRecord(), revision: 2, updatedAt: "2026-12-29T01:01:00Z" };
    const adapter = { version: 1, async transitionExecution(request) {
      return envelope(request, "revision_conflict", current);
    }};
    const result = await transitionTaskExecutionDurably(adapter, commandInput());
    assert.equal(result.status, "revision_conflict");
    assert.equal(result.record.revision, 2);
  },
  async "not-found-null-record"() {
    const adapter = { version: 1, async transitionExecution(request) {
      return envelope(request, "not_found", null);
    }};
    const result = await transitionTaskExecutionDurably(adapter, commandInput());
    assert.equal(result.status, "not_found");
    assert.equal(result.record, null);
  },
  async "reject-cross-tenant-result-binding"() {
    const adapter = { version: 1, async transitionExecution(request) {
      return { ...envelope(request, "applied", transitionTaskExecution(request.record, request.command)), tenantId: "other-tenant" };
    }};
    await assert.rejects(transitionTaskExecutionDurably(adapter, commandInput()), /binding/);
  },
  async "reject-fabricated-transition-record"() {
    const adapter = { version: 1, async transitionExecution(request) {
      const next = transitionTaskExecution(request.record, request.command);
      return envelope(request, "applied", { ...next, status: "succeeded" });
    }};
    await assert.rejects(transitionTaskExecutionDurably(adapter, commandInput()), /deterministic transition/);
  },
  async "invalid-command-never-reaches-adapter"() {
    let calls = 0;
    const adapter = { version: 1, async transitionExecution() { calls += 1; } };
    const input = commandInput({ command: { action: "claim", expectedRevision: 7, now: "2026-12-29T01:01:00Z" } });
    await assert.rejects(transitionTaskExecutionDurably(adapter, input), /expectedRevision/);
    assert.equal(calls, 0);
  },
  async "ambiguous-error-is-not-retried"() {
    let calls = 0;
    const failure = new Error("connection lost after commit");
    const adapter = { version: 1, async transitionExecution() { calls += 1; throw failure; } };
    await assert.rejects(transitionTaskExecutionDurably(adapter, commandInput()), error => error === failure);
    assert.equal(calls, 1);
  },
  async "reject-accessor-without-getter-execution"() {
    let getterCalled = false;
    const input = commandInput();
    Object.defineProperty(input, "operationId", {
      enumerable: true, get() { getterCalled = true; return "attacker-operation"; }
    });
    let calls = 0;
    const adapter = { version: 1, async transitionExecution() { calls += 1; } };
    await assert.rejects(transitionTaskExecutionDurably(adapter, input), /accessor/);
    assert.equal(getterCalled, false);
    assert.equal(calls, 0);
  }
};

test("task execution persistence evaluation suite passes all deterministic cases", async () => {
  const results = [];
  for (const fixture of taskExecutionPersistenceEvaluationSuite.cases) {
    try {
      await evaluators[fixture.id]();
      results.push({ id: fixture.id, status: "passed" });
    } catch (error) {
      results.push({ id: fixture.id, status: "failed", error: error.message });
    }
  }
  const passed = results.filter(result => result.status === "passed").length;
  const failed = results.length - passed;
  const report = {
    summary: { total: results.length, passed, failed, passRate: results.length ? passed / results.length : 1 },
    results
  };
  assert.deepEqual(report.summary, { total: 9, passed: 9, failed: 0, passRate: 1 });
  assert.ok(report.results.every(result => result.status === "passed"));
});
