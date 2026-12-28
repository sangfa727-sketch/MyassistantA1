import test from "node:test";
import assert from "node:assert/strict";
import { validateWorkContext } from "../lib/work-assistant/work-context-contract.mjs";
import { transitionWorkContext, WorkContextRevisionConflictError } from "../lib/work-assistant/work-context-transition.mjs";

const snapshot = (overrides = {}) => ({
  version: 1, contextId: "ctx-1", actorId: "actor-1", tenantId: "tenant-1",
  sessionId: "session-1", conversationId: "conversation-1", revision: 4,
  status: "active", createdAt: "2026-12-28T10:00:00Z",
  updatedAt: "2026-12-28T10:01:00Z", expiresAt: "2026-12-28T11:00:00Z",
  summary: "Supplier comparison", taskIds: ["research", "compare", "report"],
  activeTaskId: "research", completedTaskIds: [],
  pendingTaskIds: ["research", "compare", "report"], ...overrides
});
const cmd = (action, now, extra = {}) => ({ expectedRevision: 4, action, now, ...extra });

test("completes only the active task and advances deterministically", () => {
  const next = transitionWorkContext(snapshot(), cmd("complete_task", "2026-12-28T10:02:00Z", { taskId: "research" }));
  assert.equal(next.revision, 5);
  assert.equal(next.activeTaskId, "compare");
  assert.deepEqual(next.completedTaskIds, ["research"]);
  assert.deepEqual(next.pendingTaskIds, ["compare", "report"]);
});

test("last task completion moves context to completed terminal state", () => {
  const current = snapshot({ activeTaskId: "report", completedTaskIds: ["research", "compare"], pendingTaskIds: ["report"] });
  const next = transitionWorkContext(current, cmd("complete_task", "2026-12-28T10:02:00Z", { taskId: "report" }));
  assert.equal(next.status, "completed");
  assert.equal(next.activeTaskId, null);
  assert.deepEqual(next.pendingTaskIds, []);
});

test("pause and resume preserve pending tasks and select the first pending task", () => {
  const paused = transitionWorkContext(snapshot(), cmd("pause", "2026-12-28T10:02:00Z"));
  assert.equal(paused.status, "paused");
  assert.equal(paused.activeTaskId, null);
  const resumed = transitionWorkContext(paused, { expectedRevision: 5, action: "resume", now: "2026-12-28T10:03:00Z" });
  assert.equal(resumed.status, "active");
  assert.equal(resumed.activeTaskId, "research");
  assert.equal(resumed.revision, 6);
});

test("rejects stale revisions with a typed conflict and no input mutation", () => {
  const input = snapshot();
  assert.throws(() => transitionWorkContext(input, cmd("pause", "2026-12-28T10:02:00Z", { expectedRevision: 3 })),
    (error) => error instanceof WorkContextRevisionConflictError &&
      error.code === "REVISION_CONFLICT" && error.actualRevision === 4);
  assert.equal(input.revision, 4);
  assert.equal(input.status, "active");
});

test("rejects invalid transitions, non-active task completion, and terminal changes", () => {
  assert.throws(() => transitionWorkContext(snapshot(), cmd("complete_task", "2026-12-28T10:02:00Z", { taskId: "compare" })), /active task/);
  assert.throws(() => transitionWorkContext(snapshot({ status: "paused", activeTaskId: null }), cmd("pause", "2026-12-28T10:02:00Z")), /only active/);
  assert.throws(() => transitionWorkContext(snapshot({ status: "completed", activeTaskId: null, completedTaskIds: ["research", "compare", "report"], pendingTaskIds: [] }), cmd("resume", "2026-12-28T10:02:00Z")), /terminal/);
});

test("expires only at or after expiry and prevents later work transitions", () => {
  assert.throws(() => transitionWorkContext(snapshot(), cmd("expire", "2026-12-28T10:59:59Z")), /before expiresAt/);
  const expired = transitionWorkContext(snapshot(), cmd("expire", "2026-12-28T11:00:00Z"));
  assert.equal(expired.status, "expired");
  assert.equal(expired.activeTaskId, null);
  assert.throws(() => transitionWorkContext(expired, { expectedRevision: 5, action: "resume", now: "2026-12-28T11:01:00Z" }), /terminal/);
});

test("rejects malformed commands, accessors, unknown keys, and non-monotonic timestamps", () => {
  assert.throws(() => transitionWorkContext(snapshot(), { ...cmd("pause", "2026-12-28T10:02:00Z"), force: true }), /unsupported/);
  const hostile = cmd("pause", "2026-12-28T10:02:00Z");
  let called = false;
  Object.defineProperty(hostile, "now", { enumerable: true, get() { called = true; return "2026-12-28T10:02:00Z"; } });
  assert.throws(() => transitionWorkContext(snapshot(), hostile), /accessor/);
  assert.equal(called, false);
  assert.throws(() => transitionWorkContext(snapshot(), cmd("pause", "2026-12-28T10:01:00Z")), /later than updatedAt/);
});

test("rejects revision overflow and expired contexts for non-expiry commands", () => {
  assert.throws(() => transitionWorkContext(snapshot({ revision: Number.MAX_SAFE_INTEGER }), { expectedRevision: Number.MAX_SAFE_INTEGER, action: "pause", now: "2026-12-28T10:02:00Z" }), /revision limit/);
  assert.throws(() => transitionWorkContext(snapshot({ status: "expired", activeTaskId: null }), cmd("resume", "2026-12-28T10:02:00Z")), /terminal/);
});

test("transition results remain valid isolated snapshots", () => {
  const input = snapshot();
  const result = transitionWorkContext(input, cmd("pause", "2026-12-28T10:02:00Z"));
  result.pendingTaskIds.pop();
  assert.equal(input.pendingTaskIds.length, 3);
  assert.equal(validateWorkContext(input).revision, 4);
});
