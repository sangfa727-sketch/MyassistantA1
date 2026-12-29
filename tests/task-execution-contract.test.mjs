import test from "node:test";
import assert from "node:assert/strict";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const input = (overrides = {}) => ({
  version: 1, executionId: "exec-1", actorId: "actor-1", tenantId: "tenant-1",
  taskId: "task-1", capabilityId: "notes.create", effect: "draft_write",
  resource: { type: "note", id: "note-1" }, payloadDigest: "a".repeat(64),
  idempotencyKey: "tenant-1:task-1:payload-a", maxAttempts: 3,
  now: "2026-12-29T01:00:00Z", ...overrides
});
const command = (action, now, extra = {}) => ({ action, now, expectedRevision: 1, ...extra });
const create = (overrides = {}) => createTaskExecution(input(overrides));
const apply = (record, action, now, extra = {}) =>
  transitionTaskExecution(record, { action, now, expectedRevision: record.revision, ...extra });

test("creates a queued execution with immutable scope and stable idempotency identity", () => {
  const source = input();
  const before = structuredClone(source);
  const record = createTaskExecution(source);
  assert.equal(record.status, "queued");
  assert.equal(record.attempt, 0);
  assert.equal(record.revision, 1);
  assert.equal(record.idempotencyKey, source.idempotencyKey);
  record.resource.id = "tampered";
  assert.deepEqual(source, before);
});

test("claims, starts, heartbeats and succeeds only under the active worker lease", () => {
  const queued = create();
  const claimed = apply(queued, "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  assert.equal(claimed.status, "claimed");
  assert.equal(claimed.attempt, 1);
  const running = apply(claimed, "start", "2026-12-29T01:02:00Z", { workerId: "worker-a" });
  assert.equal(running.status, "running");
  const heartbeat = apply(running, "heartbeat", "2026-12-29T01:03:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:08:00Z"
  });
  const done = apply(heartbeat, "succeed", "2026-12-29T01:04:00Z", { workerId: "worker-a" });
  assert.equal(done.status, "succeeded");
  assert.equal(done.finishedAt, "2026-12-29T01:04:00Z");
  assert.equal(done.workerId, null);
  assert.equal(done.leaseExpiresAt, null);
});

test("rejects stale revisions and worker ownership mismatches", () => {
  const claimed = apply(create(), "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  assert.throws(() => transitionTaskExecution(claimed, command("start", "2026-12-29T01:02:00Z", {
    expectedRevision: 1, workerId: "worker-a"
  })), (error) => error.code === "REVISION_CONFLICT");
  assert.throws(() => apply(claimed, "start", "2026-12-29T01:02:00Z", { workerId: "worker-b" }), /owner mismatch/);
});

test("rejects expired lease actions and enforces heartbeat bounds", () => {
  const claimed = apply(create(), "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  assert.throws(() => apply(claimed, "start", "2026-12-29T01:05:00Z", { workerId: "worker-a" }), /lease has expired/);
  assert.throws(() => apply(claimed, "heartbeat", "2026-12-29T01:02:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:20:00Z"
  }), /at most 15 minutes/);
});

test("retryable failure enters retry_wait and cannot be claimed before retryAt", () => {
  const claimed = apply(create(), "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  const running = apply(claimed, "start", "2026-12-29T01:02:00Z", { workerId: "worker-a" });
  const retry = apply(running, "fail", "2026-12-29T01:03:00Z", {
    workerId: "worker-a", failureCode: "TEMPORARY_UPSTREAM", retryable: true,
    retryAt: "2026-12-29T01:04:00Z"
  });
  assert.equal(retry.status, "retry_wait");
  assert.equal(retry.attempt, 1);
  assert.throws(() => apply(retry, "claim", "2026-12-29T01:03:59Z", {
    workerId: "worker-b", leaseExpiresAt: "2026-12-29T01:08:00Z"
  }), /retry is not due/);
  const next = apply(retry, "claim", "2026-12-29T01:04:00Z", {
    workerId: "worker-b", leaseExpiresAt: "2026-12-29T01:08:00Z"
  });
  assert.equal(next.attempt, 2);
});

test("non-retryable and exhausted failures become terminal failed", () => {
  let record = create({ maxAttempts: 1 });
  record = apply(record, "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  record = apply(record, "start", "2026-12-29T01:02:00Z", { workerId: "worker-a" });
  const failed = apply(record, "fail", "2026-12-29T01:03:00Z", {
    workerId: "worker-a", failureCode: "INVALID_INPUT", retryable: true,
    retryAt: "2026-12-29T01:04:00Z"
  });
  assert.equal(failed.status, "failed");
  assert.equal(failed.failureCode, "INVALID_INPUT");
  assert.equal(failed.finishedAt, "2026-12-29T01:03:00Z");
});

test("expired worker leases are reclaimed to retry or terminal failure", () => {
  let record = apply(create(), "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  record = apply(record, "start", "2026-12-29T01:02:00Z", { workerId: "worker-a" });
  const retry = apply(record, "reclaim_expired", "2026-12-29T01:05:00Z", {
    retryAt: "2026-12-29T01:06:00Z"
  });
  assert.equal(retry.status, "retry_wait");
  assert.equal(retry.workerId, null);
  assert.equal(retry.startedAt, null);
  let exhausted = create({ maxAttempts: 1 });
  exhausted = apply(exhausted, "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  const failed = apply(exhausted, "reclaim_expired", "2026-12-29T01:05:00Z");
  assert.equal(failed.status, "failed");
  assert.equal(failed.failureCode, "LEASE_EXPIRED");
});

test("cancellation is terminal and blocks further transitions", () => {
  const cancelled = apply(create(), "cancel", "2026-12-29T01:01:00Z");
  assert.equal(cancelled.status, "cancelled");
  assert.throws(() => apply(cancelled, "claim", "2026-12-29T01:02:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:06:00Z"
  }), /terminal execution/);
});

test("rejects malformed records, accessors, invalid digest, lease and retry windows", () => {
  assert.throws(() => create({ payloadDigest: "bad" }), /SHA-256/);
  assert.throws(() => create({ maxAttempts: 11 }), /maxAttempts/);
  const hostile = input();
  let invoked = false;
  Object.defineProperty(hostile, "actorId", { enumerable: true, get() { invoked = true; return "attacker"; } });
  assert.throws(() => createTaskExecution(hostile), /accessor/);
  assert.equal(invoked, false);
  assert.throws(() => apply(create(), "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:30:00Z"
  }), /at most 15 minutes/);
});

test("transition results are isolated and do not mutate source records", () => {
  const queued = create();
  const claimed = apply(queued, "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  claimed.resource.id = "changed";
  assert.equal(queued.status, "queued");
  assert.equal(queued.resource.id, "note-1");
});

test("rejects action-inappropriate command fields and invalid creation version", () => {
  assert.throws(() => create({ version: 2 }), /version must be 1/);
  const queued = create();
  assert.throws(() => transitionTaskExecution(queued, {
    action: "claim", now: "2026-12-29T01:01:00Z", expectedRevision: 1,
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z", retryable: true
  }), /not valid for this action/);
});

test("expired lease owner cannot cancel after lease expiry", () => {
  const claimed = apply(create(), "claim", "2026-12-29T01:01:00Z", {
    workerId: "worker-a", leaseExpiresAt: "2026-12-29T01:05:00Z"
  });
  assert.throws(() => apply(claimed, "cancel", "2026-12-29T01:05:00Z", {
    workerId: "worker-a"
  }), /lease has expired/);
});


test("validateTaskExecutionRecord normalizes a valid snapshot and rejects malformed persisted fields", async () => {
  const { validateTaskExecutionRecord } = await import("../lib/work-assistant/task-execution-contract.mjs");
  const record = createTaskExecution({
    version: 1, executionId: "validate-record-1", actorId: "actor-1", tenantId: "tenant-1",
    taskId: "task-1", capabilityId: "notes.read", effect: "read_only",
    resource: { type: "note", id: "note-1" }, payloadDigest: "a".repeat(64),
    idempotencyKey: "tenant-1:validate-record-1", now: "2026-12-30T00:00:00Z"
  });
  assert.equal(validateTaskExecutionRecord(record).status, "queued");
  assert.throws(() => validateTaskExecutionRecord({ ...record, tenantId: "" }), /tenantId is invalid/);
});
