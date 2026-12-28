const STATUSES = new Set(["active", "paused", "completed", "expired"]);
const CONTEXT_KEYS = [
  "version", "contextId", "actorId", "tenantId", "sessionId", "conversationId",
  "revision", "status", "createdAt", "updatedAt", "expiresAt", "summary",
  "taskIds", "activeTaskId", "completedTaskIds", "pendingTaskIds"
];
const MAX_TASKS = 50;
const MAX_ID = 160;
const MAX_SUMMARY = 2000;

function assertPlainDataObject(value, allowedKeys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(label + " must be a plain object");
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !allowedKeys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}

function cleanText(value, maxLength, label) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const normalized = value.normalize("NFC").replace(/[\\u0000-\\u001F\\u007F]/g, " ").replace(/\\s+/gu, " ").trim();
  if (!normalized || normalized.length > maxLength) {
    throw new TypeError(label + " must contain 1 to " + maxLength + " characters");
  }
  return normalized;
}

function timestamp(value, label) {
  const result = cleanText(value, 20, label);
  if (!/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/u.test(result) ||
      !Number.isFinite(Date.parse(result)) ||
      new Date(Date.parse(result)).toISOString().slice(0, 19) + "Z" !== result) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return result;
}

function readIdList(value, label, required = false) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > MAX_TASKS) {
    throw new TypeError(label + " must be a plain array with at most " + MAX_TASKS + " items");
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes("length")) {
    throw new TypeError(label + " must be a dense data array");
  }
  const result = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " must not contain accessors or holes");
    }
    result.push(cleanText(descriptor.value, MAX_ID, label + " item"));
  }
  if (required && !result.length) throw new TypeError(label + " must not be empty");
  if (new Set(result).size !== result.length) throw new TypeError(label + " items must be unique");
  return result;
}

/**
 * Validate an untrusted work-context snapshot and return isolated normalized data.
 * Identity fields are scope claims only; callers must replace/verify them against
 * authenticated server-side identity before reading or writing any context.
 */
export function validateWorkContext(input) {
  assertPlainDataObject(input, CONTEXT_KEYS, "work context");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!STATUSES.has(input.status)) throw new TypeError("status is invalid");
  if (!Number.isSafeInteger(input.revision) || input.revision < 1) {
    throw new TypeError("revision must be a positive safe integer");
  }

  const createdAt = timestamp(input.createdAt, "createdAt");
  const updatedAt = timestamp(input.updatedAt, "updatedAt");
  const expiresAt = timestamp(input.expiresAt, "expiresAt");
  if (Date.parse(updatedAt) < Date.parse(createdAt)) {
    throw new TypeError("updatedAt must not predate createdAt");
  }
  if (Date.parse(expiresAt) <= Date.parse(createdAt)) {
    throw new TypeError("expiresAt must be after createdAt");
  }

  const taskIds = readIdList(input.taskIds, "taskIds", true);
  const completedTaskIds = readIdList(input.completedTaskIds, "completedTaskIds");
  const pendingTaskIds = readIdList(input.pendingTaskIds, "pendingTaskIds");
  const taskSet = new Set(taskIds);
  if (completedTaskIds.some((id) => !taskSet.has(id)) ||
      pendingTaskIds.some((id) => !taskSet.has(id))) {
    throw new TypeError("completed and pending tasks must belong to taskIds");
  }
  if (completedTaskIds.some((id) => pendingTaskIds.includes(id)) ||
      completedTaskIds.length + pendingTaskIds.length !== taskIds.length) {
    throw new TypeError("completed and pending tasks must partition taskIds without overlap");
  }

  const activeTaskId = input.activeTaskId === null
    ? null
    : cleanText(input.activeTaskId, MAX_ID, "activeTaskId");
  if (activeTaskId !== null && !pendingTaskIds.includes(activeTaskId)) {
    throw new TypeError("activeTaskId must identify a pending task");
  }
  if (input.status === "active" && activeTaskId === null) {
    throw new TypeError("active context requires an activeTaskId");
  }
  if (input.status !== "active" && activeTaskId !== null) {
    throw new TypeError("only active context may identify an activeTaskId");
  }
  if (input.status === "paused" && pendingTaskIds.length === 0) {
    throw new TypeError("paused context requires pending tasks");
  }
  if (input.status === "completed" &&
      (pendingTaskIds.length !== 0 || completedTaskIds.length !== taskIds.length)) {
    throw new TypeError("completed context requires every task to be completed");
  }
  if (input.status === "expired" && pendingTaskIds.length === 0 &&
      completedTaskIds.length !== taskIds.length) {
    throw new TypeError("expired context with no pending tasks must be fully completed");
  }

  return {
    version: 1,
    contextId: cleanText(input.contextId, MAX_ID, "contextId"),
    actorId: cleanText(input.actorId, MAX_ID, "actorId"),
    tenantId: cleanText(input.tenantId, MAX_ID, "tenantId"),
    sessionId: cleanText(input.sessionId, MAX_ID, "sessionId"),
    conversationId: cleanText(input.conversationId, MAX_ID, "conversationId"),
    revision: input.revision,
    status: input.status,
    createdAt,
    updatedAt,
    expiresAt,
    summary: cleanText(input.summary, MAX_SUMMARY, "summary"),
    taskIds,
    activeTaskId,
    completedTaskIds,
    pendingTaskIds
  };
}
