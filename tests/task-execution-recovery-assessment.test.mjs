import test from "node:test";
import assert from "node:assert/strict";
import { assessTaskExecutionRecovery } from "../lib/work-assistant/task-execution-recovery-assessment.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const digest = "b".repeat(64);
const resource = { type: "note", id: "note-1" };
function queued() {
  return createTaskExecution({ version: 1, executionId: "recovery-1", actorId: "actor-1", tenantId: "tenant-1", taskId: "task-1", capabilityId: "notes.read", effect: "read_only", resource, payloadDigest: digest, idempotencyKey: "tenant-1:recovery-1", now: "2026-12-30T00:00:00Z", maxAttempts: 2 });
}
function leased(status = "running", attempts = 1) {
  let record = queued();
  record = transitionTaskExecution(record, { action: "claim", expectedRevision: 1, now: "2026-12-30T00:01:00Z", workerId: "worker-1", leaseExpiresAt: "2026-12-30T00:05:00Z" });
  if (status === "running") record = transitionTaskExecution(record, { action: "start", expectedRevision: 2, now: "2026-12-30T00:02:00Z", workerId: "worker-1" });
  if (attempts === 2) record = { ...record, attempt: 2, maxAttempts: 2 };
  return record;
}
const base = { version: 1, now: "2026-12-30T00:06:00Z", observedEffectStatus: "not_started", retryAt: "2026-12-30T00:07:00Z" };

test("queued work is ready to claim without mutating the snapshot", () => {
  const record = queued();
  const before = structuredClone(record);
  const result = assessTaskExecutionRecovery({ ...base, record });
  assert.equal(result.decision, "ready_to_claim");
  assert.deepEqual(record, before);
});
test("retry_wait remains blocked until retryAt", () => {
  let record = queued();
  record = transitionTaskExecution(record, { action: "claim", expectedRevision: 1, now: "2026-12-30T00:01:00Z", workerId: "worker-1", leaseExpiresAt: "2026-12-30T00:05:00Z" });
  record = transitionTaskExecution(record, { action: "fail", expectedRevision: 2, now: "2026-12-30T00:02:00Z", workerId: "worker-1", failureCode: "TEMP", retryable: true, retryAt: "2026-12-30T00:10:00Z" });
  assert.equal(assessTaskExecutionRecovery({ ...base, record }).decision, "wait_until_retry");
  assert.equal(assessTaskExecutionRecovery({ ...base, now: "2026-12-30T00:10:00Z", record }).decision, "ready_to_claim");
});
test("queued or retry_wait work with ambiguous external effect requires reconciliation", () => {
  const record = queued();
  for (const observedEffectStatus of ["unknown", "accepted", "completed"]) {
    const result = assessTaskExecutionRecovery({ ...base, observedEffectStatus, record });
    assert.equal(result.decision, "reconciliation_required");
    assert.equal(result.command, undefined);
  }
});
test("unexpired lease is not reclaimed", () => {
  const result = assessTaskExecutionRecovery({ ...base, now: "2026-12-30T00:04:00Z", record: leased() });
  assert.equal(result.decision, "lease_active");
});
test("expired lease with confirmed no external effect proposes deterministic reclaim", () => {
  const record = leased();
  const result = assessTaskExecutionRecovery({ ...base, record });
  assert.equal(result.decision, "reclaim_expired_lease");
  assert.equal(result.command.action, "reclaim_expired");
  assert.equal(result.proposedRecord.status, "retry_wait");
  assert.equal(result.proposedRecord.revision, record.revision + 1);
  assert.equal(record.status, "running");
});
test("unknown, accepted, or completed external effect requires reconciliation", () => {
  for (const observedEffectStatus of ["unknown", "accepted", "completed"]) {
    const result = assessTaskExecutionRecovery({ ...base, observedEffectStatus, record: leased() });
    assert.equal(result.decision, "reconciliation_required");
    assert.equal(result.command, undefined);
  }
});
test("exhausted attempts fail on reclaim without scheduling another retry", () => {
  const record = leased("running", 2);
  const result = assessTaskExecutionRecovery({ ...base, retryAt: undefined, record });
  assert.equal(result.decision, "reclaim_expired_lease");
  assert.equal(result.proposedRecord.status, "failed");
  assert.equal(result.proposedRecord.failureCode, "LEASE_EXPIRED");
});
test("terminal execution is never rescheduled", () => {
  let record = queued();
  record = transitionTaskExecution(record, { action: "cancel", expectedRevision: 1, now: "2026-12-30T00:01:00Z" });
  assert.equal(assessTaskExecutionRecovery({ ...base, record }).decision, "terminal");
});
test("invalid retry window and hostile accessor fail closed", () => {
  assert.throws(() => assessTaskExecutionRecovery({ ...base, retryAt: "2026-12-30T00:06:00Z", record: leased() }), /retryAt must be within/);
  let invoked = false;
  const hostile = { ...base, record: leased() };
  Object.defineProperty(hostile, "extra", { enumerable: true, get() { invoked = true; throw new Error("getter"); } });
  assert.throws(() => assessTaskExecutionRecovery(hostile), /unsupported field or accessor/);
  assert.equal(invoked, false);
});
