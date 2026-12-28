import { validateTaskPlan } from "./task-plan-contract.mjs";

const INPUT_KEYS = ["version", "taskPlan", "completedTaskIds", "maxParallel"];
const MAX_PARALLEL = 10;

function assertPlainDataObject(value, allowedKeys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !allowedKeys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(`${label} contains an unsupported field or accessor`);
    }
  }
}

function readIds(value, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > 50) {
    throw new TypeError(`${label} must be a plain array with at most 50 items`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes("length")) {
    throw new TypeError(`${label} must be a dense data array`);
  }
  const result = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(`${label} must not contain accessors or holes`);
    }
    const id = descriptor.value;
    if (typeof id !== "string" || !id.trim() || id.length > 80) {
      throw new TypeError(`${label} items must be non-empty task IDs`);
    }
    result.push(id);
  }
  if (new Set(result).size !== result.length) {
    throw new TypeError(`${label} must contain unique task IDs`);
  }
  return result;
}

/**
 * Build a deterministic dependency-aware schedule from a validated task plan.
 * This returns proposal data only; it does not start, authorize, or execute tasks.
 */
export function createWorkflowSchedule(input) {
  assertPlainDataObject(input, INPUT_KEYS, "workflow schedule input");
  if (input.version !== 1) throw new TypeError("version must be 1");

  const plan = validateTaskPlan(input.taskPlan);
  if (plan.status !== "ready") {
    throw new TypeError("workflow scheduling requires a ready task plan");
  }

  const completedTaskIds = readIds(input.completedTaskIds, "completedTaskIds");
  const maxParallel = input.maxParallel;
  if (!Number.isSafeInteger(maxParallel) || maxParallel < 1 || maxParallel > MAX_PARALLEL) {
    throw new TypeError(`maxParallel must be an integer from 1 to ${MAX_PARALLEL}`);
  }

  const taskById = new Map(plan.tasks.map((task) => [task.id, task]));
  const knownIds = new Set(taskById.keys());
  const completed = new Set(completedTaskIds);
  for (const id of completed) {
    if (!knownIds.has(id)) throw new TypeError(`unknown completed task ID: ${id}`);
  }
  for (const id of completed) {
    const task = taskById.get(id);
    for (const dependency of task.dependsOn) {
      if (!completed.has(dependency)) {
        throw new TypeError(`completed task ${id} has incomplete dependency ${dependency}`);
      }
    }
  }

  const remaining = plan.tasks.filter((task) => !completed.has(task.id));
  const scheduled = new Set(completed);
  const executionWaves = [];
  while (scheduled.size < plan.tasks.length) {
    const available = remaining
      .filter((task) => !scheduled.has(task.id) && task.dependsOn.every((id) => scheduled.has(id)))
      .slice(0, maxParallel)
      .map((task) => task.id);
    if (!available.length) {
      // validateTaskPlan already rejects cycles; this is a defensive invariant.
      throw new TypeError("workflow tasks cannot be scheduled from the supplied dependency graph");
    }
    executionWaves.push(available);
    for (const id of available) scheduled.add(id);
  }

  const remainingTaskIds = executionWaves.flat();
  return {
    version: 1,
    status: remainingTaskIds.length ? "ready" : "completed",
    completedTaskIds,
    maxParallel,
    executionWaves,
    nextTaskIds: executionWaves[0] ? [...executionWaves[0]] : [],
    remainingTaskIds
  };
}
