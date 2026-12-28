import { validateWorkContext } from "./work-context-contract.mjs";

const COMMAND_KEYS = ["expectedRevision", "action", "taskId", "now"];
const ACTIONS = new Set(["complete_task", "pause", "resume", "expire"]);

function assertCommand(command) {
  if (command === null || typeof command !== "object" || Array.isArray(command) ||
      (Object.getPrototypeOf(command) !== Object.prototype && Object.getPrototypeOf(command) !== null)) {
    throw new TypeError("command must be a plain object");
  }
  for (const key of Reflect.ownKeys(command)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(command, key) : null;
    if (!descriptor || !COMMAND_KEYS.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError("command contains an unsupported field or accessor");
    }
  }
  if (!Number.isSafeInteger(command.expectedRevision) || command.expectedRevision < 1) {
    throw new TypeError("expectedRevision must be a positive safe integer");
  }
  if (!ACTIONS.has(command.action)) throw new TypeError("action is invalid");
  if (command.action === "complete_task") {
    if (typeof command.taskId !== "string" || !command.taskId.trim() || command.taskId.length > 160) {
      throw new TypeError("taskId is required for complete_task");
    }
  } else if (Object.hasOwn(command, "taskId")) {
    throw new TypeError("taskId is only valid for complete_task");
  }
  if (typeof command.now !== "string" ||
      !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/u.test(command.now) ||
      !Number.isFinite(Date.parse(command.now)) ||
      new Date(Date.parse(command.now)).toISOString().slice(0, 19) + "Z" !== command.now) {
    throw new TypeError("now must be a valid UTC ISO timestamp (seconds precision)");
  }
}

export class WorkContextRevisionConflictError extends Error {
  constructor(expectedRevision, actualRevision) {
    super("work context revision conflict");
    this.name = "WorkContextRevisionConflictError";
    this.code = "REVISION_CONFLICT";
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

/**
 * Apply one deterministic lifecycle command to a validated snapshot.
 * Persistence callers must atomically compare-and-swap the returned revision;
 * this pure function alone cannot prevent concurrent database writes.
 */
export function transitionWorkContext(input, command) {
  const current = validateWorkContext(input);
  assertCommand(command);
  if (command.expectedRevision !== current.revision) {
    throw new WorkContextRevisionConflictError(command.expectedRevision, current.revision);
  }
  if (current.revision === Number.MAX_SAFE_INTEGER) {
    throw new RangeError("work context revision limit reached");
  }
  const nowMs = Date.parse(command.now);
  if (nowMs <= Date.parse(current.updatedAt)) {
    throw new TypeError("now must be later than updatedAt");
  }

  let status = current.status;
  let activeTaskId = current.activeTaskId;
  let completedTaskIds = [...current.completedTaskIds];
  let pendingTaskIds = [...current.pendingTaskIds];

  if (command.action === "expire") {
    if (status === "completed" || status === "expired") {
      throw new TypeError("terminal context cannot transition");
    }
    if (nowMs < Date.parse(current.expiresAt)) {
      throw new TypeError("context cannot expire before expiresAt");
    }
    status = "expired";
    activeTaskId = null;
  } else {
    // Terminal state takes precedence over the elapsed-expiry check.
    if (status === "completed" || status === "expired") {
      throw new TypeError("terminal context cannot transition");
    }
    if (nowMs >= Date.parse(current.expiresAt)) {
      throw new TypeError("expired context must be expired before another transition");
    }
    if (command.action === "pause") {
      if (status !== "active") throw new TypeError("only active context can be paused");
      status = "paused";
      activeTaskId = null;
    } else if (command.action === "resume") {
      if (status !== "paused") throw new TypeError("only paused context can be resumed");
      status = "active";
      activeTaskId = pendingTaskIds[0];
    } else {
      if (status !== "active") throw new TypeError("only active context can complete a task");
      if (command.taskId !== activeTaskId) {
        throw new TypeError("only the active task can be completed");
      }
      completedTaskIds.push(activeTaskId);
      pendingTaskIds = pendingTaskIds.filter((id) => id !== activeTaskId);
      if (pendingTaskIds.length) {
        activeTaskId = pendingTaskIds[0];
      } else {
        activeTaskId = null;
        status = "completed";
      }
    }
  }

  return validateWorkContext({
    ...current,
    revision: current.revision + 1,
    status,
    updatedAt: command.now,
    activeTaskId,
    completedTaskIds,
    pendingTaskIds
  });
}
