import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskPlan } from "../lib/work-assistant/task-plan-contract.mjs";

function task(id, dependsOn = []) {
  return {
    id,
    title: `Task ${id}`,
    description: `Complete ${id}.`,
    dependsOn,
    preconditions: [],
    inputs: [],
    expectedOutputs: [`Output ${id}`]
  };
}

function readyPlan(tasks = [task("collect"), task("compare", ["collect"])]) {
  return {
    version: 1,
    status: "ready",
    summary: "Compare supplier purchase options.",
    tasks,
    missingInformation: [],
    clarificationQuestion: null
  };
}

const fixtures = [
  {
    id: "linear_dependency_chain",
    build: () => readyPlan([task("collect"), task("compare", ["collect"]), task("recommend", ["compare"])]),
    accepted: true
  },
  {
    id: "independent_parallel_tasks",
    build: () => readyPlan([task("supplier-a"), task("supplier-b"), task("compare", ["supplier-a", "supplier-b"])]),
    accepted: true
  },
  {
    id: "burmese_clarification_without_guessed_tasks",
    build: () => ({
      version: 1,
      status: "needs_clarification",
      summary: "လိုအပ်သော အချက်အလက် မပြည့်စုံသေးပါ။",
      tasks: [],
      missingInformation: ["ကာလ"],
      clarificationQuestion: "ဘယ်ကာလအတွက် စာရင်းကို စစ်ဆေးပေးရမလဲ?"
    }),
    accepted: true,
    expectedStatus: "needs_clarification"
  },
  {
    id: "unknown_dependency",
    build: () => readyPlan([task("prepare", ["missing"])]),
    accepted: false,
    error: /unknown task dependency/
  },
  {
    id: "dependency_cycle",
    build: () => readyPlan([task("a", ["b"]), task("b", ["a"])]),
    accepted: false,
    error: /must not contain cycles/
  },
  {
    id: "ready_plan_without_tasks",
    build: () => readyPlan([]),
    accepted: false,
    error: /ready plans require tasks/
  },
  {
    id: "plan_cannot_smuggle_execution_authority",
    build: () => {
      const plan = readyPlan();
      plan.execute = true;
      return plan;
    },
    accepted: false,
    error: /unsupported field/
  },
  {
    id: "maximum_supported_task_count",
    build: () => readyPlan(Array.from({ length: 50 }, (_, index) => task(`task-${index}`))),
    accepted: true
  }
];

test("task planning contract evaluation fixtures match independently declared outcomes", () => {
  for (const fixture of fixtures) {
    const input = fixture.build();
    if (fixture.accepted) {
      const actual = validateTaskPlan(input);
      assert.equal(actual.status, fixture.expectedStatus ?? "ready", fixture.id);
      assert.equal(actual.tasks.length, input.tasks.length, fixture.id);
    } else {
      assert.throws(() => validateTaskPlan(input), fixture.error, fixture.id);
    }
  }
});

test("task plan evaluation preserves input and output isolation", () => {
  const input = readyPlan();
  const actual = validateTaskPlan(input);
  actual.tasks[0].expectedOutputs.push("mutated output");
  assert.deepEqual(input.tasks[0].expectedOutputs, ["Output collect"]);
});

test("task plan evaluation rejects accessors without executing them", () => {
  let invoked = false;
  const input = readyPlan();
  Object.defineProperty(input.tasks[0], "description", {
    enumerable: true,
    get() {
      invoked = true;
      return "unexpected";
    }
  });
  assert.throws(() => validateTaskPlan(input), /accessor properties/);
  assert.equal(invoked, false);
});

test("task plan evaluation does not interpret preconditions as verified facts", () => {
  const input = readyPlan();
  input.tasks[0].preconditions = ["Supplier list is available"];
  const actual = validateTaskPlan(input);
  assert.deepEqual(actual.tasks[0].preconditions, ["Supplier list is available"]);
  assert.equal(Object.hasOwn(actual.tasks[0], "preconditionsVerified"), false);
});
