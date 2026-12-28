import test from "node:test";
import assert from "node:assert/strict";
import { runEvaluationSuite } from "../lib/evaluation/core.mjs";
import {
  transitionWorkContext,
  WorkContextRevisionConflictError
} from "../lib/work-assistant/work-context-transition.mjs";

const base = (overrides = {}) => ({
  version: 1, contextId: "ctx-eval", actorId: "actor-eval", tenantId: "tenant-eval",
  sessionId: "session-eval", conversationId: "conversation-eval", revision: 4,
  status: "active", createdAt: "2026-12-28T10:00:00Z",
  updatedAt: "2026-12-28T10:01:00Z", expiresAt: "2026-12-28T11:00:00Z",
  summary: "Evaluation fixture", taskIds: ["research", "compare", "report"],
  activeTaskId: "research", completedTaskIds: [],
  pendingTaskIds: ["research", "compare", "report"], ...overrides
});

export const workContextTransitionEvaluationSuite = {
  id: "work-context.lifecycle-transitions",
  version: "1.0.0",
  cases: [
    {
      id: "complete-active-task",
      input: { snapshot: base(), command: { expectedRevision: 4, action: "complete_task", taskId: "research", now: "2026-12-28T10:02:00Z" } },
      expected: { status: "active", revision: 5, activeTaskId: "compare", completedTaskIds: ["research"], pendingTaskIds: ["compare", "report"] }
    },
    {
      id: "complete-final-task",
      input: { snapshot: base({ activeTaskId: "report", completedTaskIds: ["research", "compare"], pendingTaskIds: ["report"] }), command: { expectedRevision: 4, action: "complete_task", taskId: "report", now: "2026-12-28T10:02:00Z" } },
      expected: { status: "completed", revision: 5, activeTaskId: null, completedTaskIds: ["research", "compare", "report"], pendingTaskIds: [] }
    },
    {
      id: "pause-preserves-pending",
      input: { snapshot: base(), command: { expectedRevision: 4, action: "pause", now: "2026-12-28T10:02:00Z" } },
      expected: { status: "paused", revision: 5, activeTaskId: null, completedTaskIds: [], pendingTaskIds: ["research", "compare", "report"] }
    },
    {
      id: "resume-selects-first-pending",
      input: { snapshot: base({ status: "paused", activeTaskId: null }), command: { expectedRevision: 4, action: "resume", now: "2026-12-28T10:02:00Z" } },
      expected: { status: "active", revision: 5, activeTaskId: "research", completedTaskIds: [], pendingTaskIds: ["research", "compare", "report"] }
    },
    {
      id: "stale-revision-conflict",
      input: { snapshot: base(), command: { expectedRevision: 3, action: "pause", now: "2026-12-28T10:02:00Z" } },
      expected: { error: "REVISION_CONFLICT", revision: 4, status: "active" }
    },
    {
      id: "expiry-inclusive-boundary",
      input: { snapshot: base(), command: { expectedRevision: 4, action: "expire", now: "2026-12-28T11:00:00Z" } },
      expected: { status: "expired", revision: 5, activeTaskId: null, pendingTaskIds: ["research", "compare", "report"] }
    },
    {
      id: "reject-expiry-before-boundary",
      input: { snapshot: base(), command: { expectedRevision: 4, action: "expire", now: "2026-12-28T10:59:59Z" } },
      expected: { error: "TypeError", message: "context cannot expire before expiresAt" }
    },
    {
      id: "reject-completing-non-active-task",
      input: { snapshot: base(), command: { expectedRevision: 4, action: "complete_task", taskId: "compare", now: "2026-12-28T10:02:00Z" } },
      expected: { error: "TypeError", message: "only the active task can be completed" }
    },
    {
      id: "reject-transition-at-expiry-without-expire",
      input: { snapshot: base(), command: { expectedRevision: 4, action: "pause", now: "2026-12-28T11:00:00Z" } },
      expected: { error: "TypeError", message: "expired context must be expired before another transition" }
    }
  ]
};

function evaluate(input) {
  try {
    const next = transitionWorkContext(input.snapshot, input.command);
    return {
      status: next.status, revision: next.revision, activeTaskId: next.activeTaskId,
      completedTaskIds: next.completedTaskIds, pendingTaskIds: next.pendingTaskIds
    };
  } catch (error) {
    if (error instanceof WorkContextRevisionConflictError) {
      return { error: error.code, revision: error.actualRevision, status: input.snapshot.status };
    }
    return { error: error.name, message: error.message };
  }
}

test("work context lifecycle transition evaluation fixtures pass", () => {
  const report = runEvaluationSuite(workContextTransitionEvaluationSuite, evaluate);
  assert.deepEqual(report.summary, { total: 9, passed: 9, failed: 0, errors: 0, passRate: 1 }, JSON.stringify(report.results));
  assert.ok(report.results.every(result => result.status === "passed"));
});

test("transition evaluation verifies input snapshots remain unchanged", () => {
  const input = base();
  const before = structuredClone(input);
  transitionWorkContext(input, { expectedRevision: 4, action: "pause", now: "2026-12-28T10:02:00Z" });
  assert.deepEqual(input, before);
});

test("transition evaluation adapter rejects unknown fixture IDs", () => {
  const report = runEvaluationSuite({
    id: "work-context.adapter-guard", version: "1.0.0",
    cases: [{ id: "unknown", input: { snapshot: base(), command: {} }, expected: null }]
  }, (input, caseId) => {
    if (caseId !== "known") throw new Error("Unknown work context evaluation case");
    return evaluate(input);
  });
  assert.equal(report.summary.errors, 1);
  assert.match(report.results[0].error.message, /Unknown work context evaluation case/);
});
