import test from "node:test";
import assert from "node:assert/strict";
import { runEvaluationSuite } from "../lib/evaluation/core.mjs";
import { createWorkflowSchedule } from "../lib/work-assistant/workflow-orchestration-contract.mjs";

const task = (id, dependsOn = []) => ({
  id, title: `Task ${id}`, description: `Perform ${id}`,
  dependsOn, preconditions: [], inputs: [], expectedOutputs: [`${id}-done`]
});
const plan = (tasks) => ({
  version: 1, status: "ready", summary: "Workflow scheduling evaluation",
  tasks, missingInformation: [], clarificationQuestion: null
});
const input = (tasks, overrides = {}) => ({
  version: 1, taskPlan: plan(tasks), completedTaskIds: [], maxParallel: 2, ...overrides
});

export const workflowSchedulingEvaluationSuite = {
  id: "workflow.scheduling-determinism",
  version: "1.0.0",
  cases: [
    {
      id: "dependency-ordering",
      input: input([task("research"), task("compare", ["research"]), task("report", ["compare"])]),
      expected: { status: "ready", waves: [["research"], ["compare"], ["report"]], next: ["research"], remaining: ["research", "compare", "report"] }
    },
    {
      id: "bounded-parallelism",
      input: input([task("a"), task("b"), task("c"), task("d"), task("e")], { maxParallel: 2 }),
      expected: { status: "ready", waves: [["a", "b"], ["c", "d"], ["e"]], next: ["a", "b"], remaining: ["a", "b", "c", "d", "e"] }
    },
    {
      id: "declaration-order-determinism",
      input: input([task("z"), task("a"), task("m")], { maxParallel: 3 }),
      expected: { status: "ready", waves: [["z", "a", "m"]], next: ["z", "a", "m"], remaining: ["z", "a", "m"] }
    },
    {
      id: "resume-from-completed-dependencies",
      input: input([task("research"), task("compare", ["research"]), task("report", ["compare"]), task("notify")], { completedTaskIds: ["research"], maxParallel: 2 }),
      expected: { status: "ready", waves: [["compare", "notify"], ["report"]], next: ["compare", "notify"], remaining: ["compare", "notify", "report"] }
    },
    {
      id: "all-tasks-completed",
      input: input([task("a"), task("b", ["a"])], { completedTaskIds: ["a", "b"] }),
      expected: { status: "completed", waves: [], next: [], remaining: [] }
    },
    {
      id: "reject-non-closed-completion",
      input: input([task("a"), task("b", ["a"])], { completedTaskIds: ["b"] }),
      expected: { error: "TypeError", message: "completed task b has incomplete dependency a" }
    },
    {
      id: "reject-unknown-completed-id",
      input: input([task("a")], { completedTaskIds: ["missing"] }),
      expected: { error: "TypeError", message: "unknown completed task ID: missing" }
    },
    {
      id: "reject-duplicate-completed-ids",
      input: input([task("a")], { completedTaskIds: ["a", "a"] }),
      expected: { error: "TypeError", message: "completedTaskIds must contain unique task IDs" }
    },
    {
      id: "reject-invalid-parallelism",
      input: input([task("a")], { maxParallel: 0 }),
      expected: { error: "TypeError", message: "maxParallel must be an integer from 1 to 10" }
    },
    {
      id: "reject-clarification-plan",
      input: {
        version: 1,
        taskPlan: {
          version: 1, status: "needs_clarification", summary: "Need a date",
          tasks: [], missingInformation: ["date"], clarificationQuestion: "Which date?"
        },
        completedTaskIds: [], maxParallel: 1
      },
      expected: { error: "TypeError", message: "workflow scheduling requires a ready task plan" }
    }
  ]
};

function evaluate(value) {
  try {
    const result = createWorkflowSchedule(value);
    return {
      status: result.status,
      waves: result.executionWaves,
      next: result.nextTaskIds,
      remaining: result.remainingTaskIds
    };
  } catch (error) {
    return { error: error.name, message: error.message };
  }
}

test("workflow scheduling evaluation fixtures pass", () => {
  const report = runEvaluationSuite(workflowSchedulingEvaluationSuite, evaluate);
  assert.deepEqual(report.summary, { total: 10, passed: 10, failed: 0, errors: 0, passRate: 1 });
  assert.ok(report.results.every(result => result.status === "passed"));
});

test("workflow scheduling rejects hostile accessors without invoking getters", () => {
  let invoked = false;
  const hostile = input([task("a")]);
  Object.defineProperty(hostile, "execute", {
    enumerable: true,
    get() { invoked = true; return true; }
  });
  assert.throws(() => createWorkflowSchedule(hostile), /unsupported field or accessor/);
  assert.equal(invoked, false);
});

test("workflow scheduling rejects sparse completed-ID arrays", () => {
  const completedTaskIds = [];
  completedTaskIds.length = 1;
  assert.throws(
    () => createWorkflowSchedule(input([task("a")], { completedTaskIds })),
    /dense data array/
  );
});

test("workflow scheduling isolates inputs and returned arrays", () => {
  const original = input([task("a"), task("b", ["a"])], { completedTaskIds: [] });
  const before = structuredClone(original);
  const result = createWorkflowSchedule(original);
  assert.deepEqual(original, before);
  result.nextTaskIds.push("tampered");
  result.executionWaves[0].push("also-tampered");
  result.remainingTaskIds.push("tampered");
  assert.deepEqual(original, before);
  assert.deepEqual(result.nextTaskIds, ["a", "tampered"]);
  assert.deepEqual(result.executionWaves, [["a", "also-tampered"], ["b"]]);
  assert.deepEqual(result.remainingTaskIds, ["a", "b", "tampered"]);
});

test("workflow scheduling accepts both parallelism boundaries", () => {
  const one = createWorkflowSchedule(input([task("a"), task("b")], { maxParallel: 1 }));
  const ten = createWorkflowSchedule(input(Array.from({ length: 10 }, (_, index) => task(`t${index}`)), { maxParallel: 10 }));
  assert.deepEqual(one.executionWaves, [["a"], ["b"]]);
  assert.equal(ten.executionWaves.length, 1);
  assert.equal(ten.executionWaves[0].length, 10);
});
