import test from "node:test";
import assert from "node:assert/strict";
import { assessTaskExecutionRecovery } from "../lib/work-assistant/task-execution-recovery-assessment.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const digest = "c".repeat(64);
const resource = { type: "note", id: "recovery-eval-note" };
const now = "2026-12-30T10:10:00Z";
const retryAt = "2026-12-30T10:15:00Z";

function queued(overrides = {}) {
  return createTaskExecution({
    version: 1, executionId: "recovery-eval-1", actorId: "actor-a", tenantId: "tenant-a",
    taskId: "task-a", capabilityId: "notes.read", effect: "read_only", resource,
    payloadDigest: digest, idempotencyKey: "tenant-a:recovery-eval-1",
    maxAttempts: 3, now: "2026-12-30T10:00:00Z", ...overrides
  });
}
function retryWaiting() {
  let record = queued();
  record = transitionTaskExecution(record, {
    action: "claim", expectedRevision: 1, now: "2026-12-30T10:01:00Z",
    workerId: "worker-a", leaseExpiresAt: "2026-12-30T10:05:00Z"
  });
  return transitionTaskExecution(record, {
    action: "fail", expectedRevision: 2, now: "2026-12-30T10:02:00Z",
    workerId: "worker-a", failureCode: "TEMPORARY", retryable: true,
    retryAt: "2026-12-30T10:20:00Z"
  });
}
function leased({ status = "running", attempt = 1, maxAttempts = 3 } = {}) {
  let record = queued({ maxAttempts });
  record = transitionTaskExecution(record, {
    action: "claim", expectedRevision: 1, now: "2026-12-30T10:01:00Z",
    workerId: "worker-a", leaseExpiresAt: "2026-12-30T10:05:00Z"
  });
  if (status === "running") record = transitionTaskExecution(record, {
    action: "start", expectedRevision: 2, now: "2026-12-30T10:02:00Z", workerId: "worker-a"
  });
  if (attempt !== record.attempt) record = { ...record, attempt };
  return record;
}
function assess(record, overrides = {}) {
  return assessTaskExecutionRecovery({
    version: 1, record, now, observedEffectStatus: "not_started",
    retryAt, ...overrides
  });
}

test("evaluation: queued snapshot is ready to claim and remains unchanged", () => {
  const record = queued();
  const before = structuredClone(record);
  const result = assess(record);
  assert.equal(result.decision, "ready_to_claim");
  assert.equal(result.expectedRevision, record.revision);
  assert.deepEqual(record, before);
});

test("evaluation: retry_wait blocks before due time and becomes claimable at due time", () => {
  const record = retryWaiting();
  assert.equal(assess(record).decision, "wait_until_retry");
  assert.equal(assess(record, { now: "2026-12-30T10:20:00Z" }).decision, "ready_to_claim");
});

test("evaluation: queued and retry_wait ambiguous effects always require reconciliation", () => {
  for (const record of [queued(), retryWaiting()]) {
    for (const observedEffectStatus of ["unknown", "accepted", "completed"]) {
      const result = assess(record, { observedEffectStatus });
      assert.equal(result.decision, "reconciliation_required");
      assert.equal(result.command, undefined);
      assert.equal(result.proposedRecord, undefined);
    }
  }
});

test("evaluation: active lease is not reclaimed when effect is known not to have started", () => {
  for (const status of ["claimed", "running"]) {
    const result = assess(leased({ status }), { now: "2026-12-30T10:04:00Z" });
    assert.equal(result.decision, "lease_active");
    assert.equal(result.command, undefined);
  }
});

test("evaluation: expired lease with not_started or not_accepted proposes deterministic retry", () => {
  for (const observedEffectStatus of ["not_started", "not_accepted"]) {
    const record = leased();
    const result = assess(record, { observedEffectStatus });
    assert.equal(result.decision, "reclaim_expired_lease");
    assert.equal(result.command.action, "reclaim_expired");
    assert.equal(result.command.expectedRevision, record.revision);
    assert.equal(result.proposedRecord.status, "retry_wait");
    assert.equal(result.proposedRecord.revision, record.revision + 1);
    assert.equal(result.proposedRecord.idempotencyKey, record.idempotencyKey);
    assert.equal(record.status, "running");
  }
});

test("evaluation: expired claimed and running leases both use the lifecycle transition contract", () => {
  for (const status of ["claimed", "running"]) {
    const record = leased({ status });
    const result = assess(record);
    const expected = transitionTaskExecution(record, result.command);
    assert.deepEqual(result.proposedRecord, expected);
  }
});

test("evaluation: ambiguous effect outcomes never emit a reclaim or retry command", () => {
  for (const observedEffectStatus of ["unknown", "accepted", "completed"]) {
    const result = assess(leased(), { observedEffectStatus });
    assert.equal(result.decision, "reconciliation_required");
    assert.equal(result.command, undefined);
    assert.equal(result.proposedRecord, undefined);
  }
});

test("evaluation: exhausted attempts transition to terminal failure without another retry time", () => {
  const record = leased({ attempt: 3, maxAttempts: 3 });
  const result = assess(record, { retryAt: undefined });
  assert.equal(result.decision, "reclaim_expired_lease");
  assert.equal(result.proposedRecord.status, "failed");
  assert.equal(result.proposedRecord.failureCode, "LEASE_EXPIRED");
  assert.equal(result.command.retryAt, undefined);
});

test("evaluation: terminal records are never scheduled again", () => {
  const record = transitionTaskExecution(queued(), {
    action: "cancel", expectedRevision: 1, now: "2026-12-30T10:01:00Z"
  });
  const result = assess(record);
  assert.equal(result.decision, "terminal");
  assert.equal(result.command, undefined);
});

test("evaluation: invalid retry windows and timestamps fail closed", () => {
  assert.throws(() => assess(leased(), { retryAt: now }), /retryAt must be within/);
  assert.throws(() => assess(leased(), { retryAt: "2026-12-31T10:10:01Z" }), /retryAt must be within/);
  assert.throws(() => assess(leased(), { now: "2026-02-30T10:10:00Z" }), /valid UTC ISO timestamp/);
});

test("evaluation: malformed persisted snapshots and accessor properties are rejected without getter execution", () => {
  const malformed = { ...queued(), tenantId: "" };
  assert.throws(() => assess(malformed), /tenantId is invalid/);
  let invoked = false;
  const hostile = queued();
  Object.defineProperty(hostile, "unexpected", {
    enumerable: true,
    get() { invoked = true; throw new Error("getter executed"); }
  });
  assert.throws(() => assess(hostile), /unsupported field or accessor/);
  assert.equal(invoked, false);
});

test("evaluation: repeated assessment is deterministic and binds actor, tenant, execution and revision", () => {
  const record = leased();
  const first = assess(record);
  const second = assess(record);
  assert.deepEqual(first, second);
  assert.equal(first.executionId, record.executionId);
  assert.equal(first.actorId, record.actorId);
  assert.equal(first.tenantId, record.tenantId);
  assert.equal(first.expectedRevision, record.revision);
  assert.equal(first.observedAt, now);
});
