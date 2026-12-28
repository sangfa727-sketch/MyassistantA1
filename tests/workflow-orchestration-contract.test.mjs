import test from "node:test";
import assert from "node:assert/strict";
import { createWorkflowSchedule } from "../lib/work-assistant/workflow-orchestration-contract.mjs";

const task = (id, dependsOn = []) => ({
  id, title: `Task ${id}`, description: `Perform ${id}`,
  dependsOn, preconditions: [], inputs: [], expectedOutputs: [`${id}-done`]
});
const plan = (tasks) => ({
  version: 1, status: "ready", summary: "Scheduling fixture",
  tasks, missingInformation: [], clarificationQuestion: null
});
const schedule = (tasks, overrides = {}) => createWorkflowSchedule({
  version: 1, taskPlan: plan(tasks), completedTaskIds: [], maxParallel: 2, ...overrides
});

test("workflow schedule groups independent tasks up to the parallel limit", () => {
  const result = schedule([task("a"), task("b"), task("c")]);
  assert.deepEqual(result.executionWaves, [["a", "b"], ["c"]]);
  assert.deepEqual(result.nextTaskIds, ["a", "b"]);
  assert.equal(result.status, "ready");
});

test("workflow schedule respects dependency order across waves", () => {
  const result = schedule([task("research"), task("compare", ["research"]), task("report", ["compare"])]);
  assert.deepEqual(result.executionWaves, [["research"], ["compare"], ["report"]]);
});

test("workflow schedule preserves declaration order for simultaneously available tasks", () => {
  const result = schedule([task("z"), task("a"), task("m")], { maxParallel: 3 });
  assert.deepEqual(result.executionWaves, [["z", "a", "m"]]);
});

test("workflow schedule resumes from completed prerequisite tasks", () => {
  const result = schedule(
    [task("research"), task("compare", ["research"]), task("report", ["compare"]), task("notify")],
    { completedTaskIds: ["research"], maxParallel: 2 }
  );
  assert.deepEqual(result.executionWaves, [["compare", "notify"], ["report"]]);
  assert.deepEqual(result.completedTaskIds, ["research"]);
});

test("workflow schedule returns completed when all tasks are complete", () => {
  const result = schedule([task("a"), task("b", ["a"])], { completedTaskIds: ["a", "b"] });
  assert.equal(result.status, "completed");
  assert.deepEqual(result.executionWaves, []);
  assert.deepEqual(result.nextTaskIds, []);
  assert.deepEqual(result.remainingTaskIds, []);
});

test("workflow schedule rejects completed tasks with incomplete dependencies", () => {
  assert.throws(
    () => schedule([task("a"), task("b", ["a"])], { completedTaskIds: ["b"] }),
    /incomplete dependency/
  );
});

test("workflow schedule rejects unknown and duplicate completed task IDs", () => {
  assert.throws(() => schedule([task("a")], { completedTaskIds: ["missing"] }), /unknown completed task ID/);
  assert.throws(() => schedule([task("a")], { completedTaskIds: ["a", "a"] }), /unique task IDs/);
});

test("workflow schedule enforces the supported parallelism range", () => {
  assert.throws(() => schedule([task("a")], { maxParallel: 0 }), /maxParallel/);
  assert.throws(() => schedule([task("a")], { maxParallel: 11 }), /maxParallel/);
  assert.throws(() => schedule([task("a")], { maxParallel: 1.5 }), /maxParallel/);
});

test("workflow schedule refuses plans that still need clarification", () => {
  const clarificationPlan = {
    version: 1, status: "needs_clarification", summary: "Need a date",
    tasks: [], missingInformation: ["date"], clarificationQuestion: "Which date?"
  };
  assert.throws(
    () => createWorkflowSchedule({ version: 1, taskPlan: clarificationPlan, completedTaskIds: [], maxParallel: 1 }),
    /ready task plan/
  );
});

test("workflow schedule rejects unknown fields and accessors without invoking getters", () => {
  const input = { version: 1, taskPlan: plan([task("a")]), completedTaskIds: [], maxParallel: 1, execute: true };
  assert.throws(() => createWorkflowSchedule(input), /unsupported field/);
  let invoked = false;
  const hostile = { version: 1, taskPlan: plan([task("a")]), completedTaskIds: [], maxParallel: 1 };
  Object.defineProperty(hostile, "execute", { enumerable: true, get() { invoked = true; return true; } });
  assert.throws(() => createWorkflowSchedule(hostile), /unsupported field or accessor/);
  assert.equal(invoked, false);
});

test("workflow schedule returns isolated arrays and does not mutate the task plan", () => {
  const inputPlan = plan([task("a"), task("b", ["a"])]);
  const before = structuredClone(inputPlan);
  const result = createWorkflowSchedule({
    version: 1, taskPlan: inputPlan, completedTaskIds: [], maxParallel: 1
  });
  result.executionWaves[0].push("tampered");
  result.remainingTaskIds.push("tampered");
  assert.deepEqual(inputPlan, before);
  assert.deepEqual(result.executionWaves, [["a", "tampered"], ["b"]]);
});
