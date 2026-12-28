import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskPlan } from "../lib/work-assistant/task-plan-contract.mjs";

function readyPlan() {
  return {
    version: 1,
    status: "ready",
    summary: "Prepare a supplier purchase comparison.",
    tasks: [
      {
        id: "collect-prices",
        title: "Collect supplier prices",
        description: "Gather current quoted prices from the selected suppliers.",
        dependsOn: [],
        preconditions: ["Supplier list is available"],
        inputs: ["Supplier identifiers", "Requested item list"],
        expectedOutputs: ["Comparable supplier price list"]
      },
      {
        id: "compare-options",
        title: "Compare purchase options",
        description: "Compare total cost and delivery terms using the collected quotes.",
        dependsOn: ["collect-prices"],
        preconditions: ["At least two valid supplier quotes are available"],
        inputs: ["Comparable supplier price list"],
        expectedOutputs: ["Ranked comparison with calculation evidence"]
      }
    ],
    missingInformation: [],
    clarificationQuestion: null
  };
}

test("accepts a valid dependency plan and returns isolated normalized data", () => {
  const input = readyPlan();
  const actual = validateTaskPlan(input);
  assert.deepEqual(actual, input);
  assert.notEqual(actual, input);
  assert.notEqual(actual.tasks, input.tasks);
  assert.notEqual(actual.tasks[0], input.tasks[0]);
  actual.tasks[0].inputs.push("local mutation");
  assert.equal(input.tasks[0].inputs.includes("local mutation"), false);
});

test("accepts a clarification plan without inventing tasks", () => {
  const actual = validateTaskPlan({
    version: 1,
    status: "needs_clarification",
    summary: "The requested work cannot yet be decomposed reliably.",
    tasks: [],
    missingInformation: ["target_period"],
    clarificationQuestion: "ဘယ်ကာလအတွက် စာရင်းကို စစ်ဆေးပေးရမလဲ?"
  });
  assert.equal(actual.status, "needs_clarification");
  assert.deepEqual(actual.tasks, []);
});

test("rejects unknown keys and unsupported versions", () => {
  const extra = readyPlan();
  extra.execute = true;
  assert.throws(() => validateTaskPlan(extra), /unsupported field/);
  const wrongVersion = readyPlan();
  wrongVersion.version = 2;
  assert.throws(() => validateTaskPlan(wrongVersion), /version must be 1/);
});

test("rejects duplicate task IDs and unknown dependencies", () => {
  const duplicate = readyPlan();
  duplicate.tasks[1].id = duplicate.tasks[0].id;
  assert.throws(() => validateTaskPlan(duplicate), /task IDs must be unique/);
  const unknown = readyPlan();
  unknown.tasks[1].dependsOn = ["missing-task"];
  assert.throws(() => validateTaskPlan(unknown), /unknown task dependency/);
});

test("rejects self-dependencies and dependency cycles", () => {
  const self = readyPlan();
  self.tasks[0].dependsOn = ["collect-prices"];
  assert.throws(() => validateTaskPlan(self), /cannot depend on itself/);
  const cycle = readyPlan();
  cycle.tasks[0].dependsOn = ["compare-options"];
  assert.throws(() => validateTaskPlan(cycle), /must not contain cycles/);
});

test("rejects sparse arrays, duplicate list values, and accessors without invoking them", () => {
  const sparse = readyPlan();
  sparse.tasks[0].inputs = new Array(1);
  assert.throws(() => validateTaskPlan(sparse), /dense data array/);
  const duplicate = readyPlan();
  duplicate.tasks[0].inputs = ["same", "same"];
  assert.throws(() => validateTaskPlan(duplicate), /must be unique/);
  let invoked = false;
  const accessor = readyPlan();
  Object.defineProperty(accessor.tasks[0], "title", {
    enumerable: true,
    get() { invoked = true; return "unexpected"; }
  });
  assert.throws(() => validateTaskPlan(accessor), /accessor properties/);
  assert.equal(invoked, false);
});

test("rejects inconsistent clarification state and empty ready plans", () => {
  const noTasks = readyPlan();
  noTasks.tasks = [];
  assert.throws(() => validateTaskPlan(noTasks), /ready plans require tasks/);
  const noQuestion = {
    version: 1,
    status: "needs_clarification",
    summary: "Need more information.",
    tasks: [],
    missingInformation: ["date"],
    clarificationQuestion: null
  };
  assert.throws(() => validateTaskPlan(noQuestion), /require missing information, one question, and no tasks/);
});

test("rejects oversized task collections and invalid task fields", () => {
  const tooMany = readyPlan();
  tooMany.tasks = Array.from({ length: 51 }, (_, index) => ({
    id: `task-${index}`,
    title: "Task",
    description: "Description",
    dependsOn: [],
    preconditions: [],
    inputs: [],
    expectedOutputs: []
  }));
  assert.throws(() => validateTaskPlan(tooMany), /at most 50 items/);
  const invalid = readyPlan();
  invalid.tasks[0].unexpected = "not allowed";
  assert.throws(() => validateTaskPlan(invalid), /unsupported field/);
});


test("rejects task-bearing clarification plans instead of accepting guessed work", () => {
  const clarification = {
    version: 1,
    status: "needs_clarification",
    summary: "A required period is missing.",
    tasks: [readyPlan().tasks[0]],
    missingInformation: ["target_period"],
    clarificationQuestion: "Which period should be reviewed?"
  };
  assert.throws(() => validateTaskPlan(clarification), /no tasks/);
});
