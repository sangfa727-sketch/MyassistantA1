const PLAN_STATUSES = new Set(["ready", "needs_clarification"]);
const PLAN_KEYS = ["version", "status", "summary", "tasks", "missingInformation", "clarificationQuestion"];
const TASK_KEYS = ["id", "title", "description", "dependsOn", "preconditions", "inputs", "expectedOutputs"];
const MAX_TASKS = 50;
const MAX_TEXT = 500;
const MAX_LIST_ITEMS = 20;

function assertPlainDataObject(value, allowedKeys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowedKeys.includes(key)) {
      throw new TypeError(`${label} contains an unsupported field`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(`${label} must not contain accessor properties`);
    }
  }
}

function readDenseArray(value, maxItems, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maxItems) {
    throw new TypeError(`${label} must be a plain array with at most ${maxItems} items`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes("length")) {
    throw new TypeError(`${label} must be a dense data array`);
  }
  const items = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(`${label} must not contain accessors or holes`);
    }
    items.push(descriptor.value);
  }
  return items;
}

function cleanText(value, maxLength, label) {
  if (typeof value !== "string") throw new TypeError(`${label} must be text`);
  const normalized = value.normalize("NFC").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/gu, " ").trim();
  if (!normalized || normalized.length > maxLength) {
    throw new TypeError(`${label} must contain 1 to ${maxLength} characters`);
  }
  return normalized;
}

function readTextList(value, label, maxItems = MAX_LIST_ITEMS) {
  const items = readDenseArray(value, maxItems, label).map((item) => cleanText(item, MAX_TEXT, `${label} item`));
  if (new Set(items).size !== items.length) throw new TypeError(`${label} items must be unique`);
  return items;
}

function assertAcyclic(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new TypeError("task dependencies must not contain cycles");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id).dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const task of tasks) visit(task.id);
}

/**
 * Validate an untrusted task decomposition and return isolated normalized data.
 * A plan is descriptive only: it does not grant permission or execute work.
 */
export function validateTaskPlan(input) {
  assertPlainDataObject(input, PLAN_KEYS, "task plan");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!PLAN_STATUSES.has(input.status)) throw new TypeError("status is invalid");
  const summary = cleanText(input.summary, MAX_TEXT, "summary");
  const taskValues = readDenseArray(input.tasks, MAX_TASKS, "tasks");
  const tasks = taskValues.map((task) => {
    assertPlainDataObject(task, TASK_KEYS, "task");
    return {
      id: cleanText(task.id, 80, "task.id"),
      title: cleanText(task.title, 160, "task.title"),
      description: cleanText(task.description, MAX_TEXT, "task.description"),
      dependsOn: readTextList(task.dependsOn, "task.dependsOn", MAX_TASKS),
      preconditions: readTextList(task.preconditions, "task.preconditions"),
      inputs: readTextList(task.inputs, "task.inputs"),
      expectedOutputs: readTextList(task.expectedOutputs, "task.expectedOutputs")
    };
  });
  const ids = tasks.map((task) => task.id);
  if (new Set(ids).size !== ids.length) throw new TypeError("task IDs must be unique");
  const idSet = new Set(ids);
  for (const task of tasks) {
    for (const dependency of task.dependsOn) {
      if (!idSet.has(dependency)) throw new TypeError(`unknown task dependency: ${dependency}`);
      if (dependency === task.id) throw new TypeError("a task cannot depend on itself");
    }
  }
  assertAcyclic(tasks);

  const missingInformation = readTextList(input.missingInformation, "missingInformation");
  const clarificationQuestion = input.clarificationQuestion === null
    ? null
    : cleanText(input.clarificationQuestion, MAX_TEXT, "clarificationQuestion");

  if (input.status === "ready") {
    if (!tasks.length || missingInformation.length || clarificationQuestion !== null) {
      throw new TypeError("ready plans require tasks and must not contain clarification fields");
    }
  } else if (!missingInformation.length || !clarificationQuestion || tasks.length !== 0) {
    throw new TypeError("needs_clarification plans require missing information, one question, and no tasks");
  }

  return {
    version: 1,
    status: input.status,
    summary,
    tasks,
    missingInformation,
    clarificationQuestion
  };
}
