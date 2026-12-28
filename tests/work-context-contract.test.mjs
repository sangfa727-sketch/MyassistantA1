import test from "node:test";
import assert from "node:assert/strict";
import { validateWorkContext } from "../lib/work-assistant/work-context-contract.mjs";

const context = (overrides = {}) => ({
  version: 1,
  contextId: "ctx-001",
  actorId: "user-1",
  tenantId: "tenant-a",
  sessionId: "session-1",
  conversationId: "conversation-1",
  revision: 1,
  status: "active",
  createdAt: "2026-12-28T10:00:00Z",
  updatedAt: "2026-12-28T10:01:00Z",
  expiresAt: "2026-12-28T11:00:00Z",
  summary: "Prepare supplier comparison",
  taskIds: ["research", "compare", "report"],
  activeTaskId: "research",
  completedTaskIds: [],
  pendingTaskIds: ["research", "compare", "report"],
  ...overrides
});

test("validates and isolates a work-context snapshot", () => {
  const input = context();
  const result = validateWorkContext(input);
  result.pendingTaskIds.push("tampered");
  result.summary = "changed";
  assert.equal(input.pendingTaskIds.length, 3);
  assert.equal(input.summary, "Prepare supplier comparison");
});

test("rejects unknown fields and accessor properties without invoking getters", () => {
  assert.throws(() => validateWorkContext({ ...context(), executionAuthorized: true }), /unsupported field/);
  let invoked = false;
  const hostile = context();
  Object.defineProperty(hostile, "actorId", {
    enumerable: true,
    get() { invoked = true; return "attacker"; }
  });
  assert.throws(() => validateWorkContext(hostile), /accessor/);
  assert.equal(invoked, false);
});

test("rejects malformed identity, revision, and timestamps", () => {
  assert.throws(() => validateWorkContext(context({ actorId: " " })), /actorId/);
  assert.throws(() => validateWorkContext(context({ revision: 0 })), /revision/);
  assert.throws(() => validateWorkContext(context({ updatedAt: "2026-12-28T09:59:59Z" })), /predate/);
  assert.throws(() => validateWorkContext(context({ expiresAt: "2026-12-28T10:00:00Z" })), /expiresAt/);
  assert.throws(() => validateWorkContext(context({ createdAt: "2026-02-30T10:00:00Z" })), /createdAt/);
});

test("requires task IDs to be unique, bounded, dense, and correctly partitioned", () => {
  assert.throws(() => validateWorkContext(context({ taskIds: ["a", "a"] })), /unique/);
  assert.throws(() => validateWorkContext(context({ taskIds: ["a"], pendingTaskIds: ["unknown"] })), /belong/);
  assert.throws(() => validateWorkContext(context({ completedTaskIds: ["research"] })), /partition/);
  const sparse = ["research"];
  sparse.length = 2;
  assert.throws(() => validateWorkContext(context({ pendingTaskIds: sparse })), /dense/);
  assert.throws(() => validateWorkContext(context({ taskIds: [] })), /must not be empty/);\n  const tooMany = Array.from({ length: 51 }, (_, index) => "task-" + index);\n  assert.throws(() => validateWorkContext(context({ taskIds: tooMany, pendingTaskIds: tooMany, activeTaskId: tooMany[0] })), /at most 50/);\n  assert.throws(() => validateWorkContext(context({ summary: "x".repeat(2001) })), /2000/);
});

test("enforces active, paused, and completed lifecycle invariants", () => {
  assert.throws(() => validateWorkContext(context({ activeTaskId: null })), /requires an activeTaskId/);
  assert.throws(() => validateWorkContext(context({ activeTaskId: "report", completedTaskIds: ["report"], pendingTaskIds: ["research", "compare"] })), /pending task/);
  assert.throws(() => validateWorkContext(context({ status: "paused", activeTaskId: null, completedTaskIds: ["research", "compare", "report"], pendingTaskIds: [] })), /requires pending/);
  assert.throws(() => validateWorkContext(context({
    status: "completed", activeTaskId: null, completedTaskIds: ["research"], pendingTaskIds: ["compare", "report"]
  })), /every task/);
  const completed = validateWorkContext(context({
    status: "completed", activeTaskId: null,
    completedTaskIds: ["research", "compare", "report"], pendingTaskIds: []
  }));
  assert.equal(completed.status, "completed");
});

test("expired snapshots may retain pending tasks but cannot claim an active task", () => {
  const expired = validateWorkContext(context({ status: "expired", activeTaskId: null }));
  assert.equal(expired.pendingTaskIds.length, 3);
  assert.throws(() => validateWorkContext(context({ status: "expired" })), /only active context/);
});

test("preserves Burmese, Shan, Chinese, and Thai context text through normalization", () => {
  const summary = "မြန်မာစာ ၵႃႉၶၢႆ 中文 ไทย";
  assert.equal(validateWorkContext(context({ summary })).summary, summary);
});
