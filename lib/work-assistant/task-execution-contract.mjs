const STATUSES = new Set(["queued", "claimed", "running", "retry_wait", "succeeded", "failed", "cancelled"]);
const EFFECTS = new Set(["read_only", "draft_write", "external_action", "financial_action", "destructive"]);
const RECORD_KEYS = ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "idempotencyKey", "status", "attempt", "maxAttempts", "revision", "createdAt", "updatedAt", "retryAt", "workerId", "leaseExpiresAt", "startedAt", "finishedAt", "failureCode"];
const COMMAND_KEYS = ["action", "expectedRevision", "now", "workerId", "leaseExpiresAt", "retryAt", "failureCode", "retryable"];
const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);
const MAX_ATTEMPTS = 10;
const MAX_LEASE_MS = 15 * 60 * 1000;
const MAX_RETRY_MS = 24 * 60 * 60 * 1000;

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const d = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!d || !keys.includes(key) || !d.enumerable || !("value" in d)) throw new TypeError(label + " contains an unsupported field or accessor");
  }
}
function text(value, label, max = 160) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const result = value.normalize("NFC").trim();
  if (!result || result.length > max || [...result].some((character) => { const code = character.codePointAt(0); return code < 32 || code === 127; })) throw new TypeError(label + " is invalid");
  return result;
}
function timestamp(value, label) {
  const result = text(value, label, 20);
  if (!Number.isFinite(Date.parse(result)) || new Date(Date.parse(result)).toISOString().slice(0, 19) + "Z" !== result) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return result;
}
function digest(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) throw new TypeError("payloadDigest must be a SHA-256 hex digest");
  return value.toLowerCase();
}
function resource(value) {
  plain(value, ["type", "id"], "resource");
  return { type: text(value.type, "resource.type", 80), id: text(value.id, "resource.id") };
}
function nullableTime(value, label) { return value === null ? null : timestamp(value, label); }
function validateRecord(input) {
  plain(input, RECORD_KEYS, "task execution");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!STATUSES.has(input.status)) throw new TypeError("status is invalid");
  if (!EFFECTS.has(input.effect)) throw new TypeError("effect is invalid");
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 0 || input.attempt > MAX_ATTEMPTS) throw new TypeError("attempt is invalid");
  if (!Number.isSafeInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > MAX_ATTEMPTS) throw new TypeError("maxAttempts is invalid");
  if (input.attempt > input.maxAttempts) throw new TypeError("attempt exceeds maxAttempts");
  if (!Number.isSafeInteger(input.revision) || input.revision < 1) throw new TypeError("revision is invalid");
  const createdAt = timestamp(input.createdAt, "createdAt");
  const updatedAt = timestamp(input.updatedAt, "updatedAt");
  if (Date.parse(updatedAt) < Date.parse(createdAt)) throw new TypeError("updatedAt must not predate createdAt");
  const retryAt = nullableTime(input.retryAt, "retryAt");
  const leaseExpiresAt = nullableTime(input.leaseExpiresAt, "leaseExpiresAt");
  const startedAt = nullableTime(input.startedAt, "startedAt");
  const finishedAt = nullableTime(input.finishedAt, "finishedAt");
  const workerId = input.workerId === null ? null : text(input.workerId, "workerId");
  const failureCode = input.failureCode === null ? null : text(input.failureCode, "failureCode", 100);
  const activeLease = input.status === "claimed" || input.status === "running";
  if (activeLease !== (workerId !== null && leaseExpiresAt !== null)) throw new TypeError("claimed/running executions require a worker lease and other states must not have one");
  if ((input.status === "queued" || input.status === "claimed") && startedAt !== null) throw new TypeError("queued/claimed executions must not have startedAt");
  if (input.status === "running" && startedAt === null) throw new TypeError("running execution requires startedAt");
  if (TERMINAL.has(input.status) !== (finishedAt !== null)) throw new TypeError("terminal executions require finishedAt");
  if ((input.status === "retry_wait") !== (retryAt !== null)) throw new TypeError("retry_wait requires retryAt");
  if (input.status !== "failed" && failureCode !== null) throw new TypeError("failureCode is only valid for failed executions");
  if (input.status === "succeeded" && failureCode !== null) throw new TypeError("succeeded execution cannot have failureCode");
  return {
    version: 1, executionId: text(input.executionId, "executionId"), actorId: text(input.actorId, "actorId"),
    tenantId: text(input.tenantId, "tenantId"), taskId: text(input.taskId, "taskId"),
    capabilityId: text(input.capabilityId, "capabilityId"), effect: input.effect,
    resource: resource(input.resource), payloadDigest: digest(input.payloadDigest),
    idempotencyKey: text(input.idempotencyKey, "idempotencyKey", 200), status: input.status,
    attempt: input.attempt, maxAttempts: input.maxAttempts, revision: input.revision,
    createdAt, updatedAt, retryAt, workerId, leaseExpiresAt, startedAt, finishedAt, failureCode
  };
}

/** Validate and normalize a persisted task-execution snapshot without applying a transition. */
export function validateTaskExecutionRecord(input) {
  return validateRecord(input);
}

/** Create an immutable proposal record only. No persistence, authorization, dispatch or execution occurs here. */
export function createTaskExecution(input) {
  plain(input, ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "idempotencyKey", "maxAttempts", "now"], "task execution input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const now = timestamp(input.now, "now");
  return validateRecord({
    version: 1, executionId: input.executionId, actorId: input.actorId, tenantId: input.tenantId,
    taskId: input.taskId, capabilityId: input.capabilityId, effect: input.effect, resource: input.resource,
    payloadDigest: input.payloadDigest, idempotencyKey: input.idempotencyKey, status: "queued",
    attempt: 0, maxAttempts: input.maxAttempts ?? 3, revision: 1, createdAt: now, updatedAt: now,
    retryAt: null, workerId: null, leaseExpiresAt: null, startedAt: null, finishedAt: null, failureCode: null
  });
}

/**
 * Apply one deterministic transition to a task-execution snapshot.
 * Persistence must use an authenticated tenant-scoped atomic compare-and-swap and unique idempotency key.
 */
export function transitionTaskExecution(input, command) {
  const current = validateRecord(input);
  plain(command, COMMAND_KEYS, "task execution command");
  if (!Number.isSafeInteger(command.expectedRevision) || command.expectedRevision < 1) throw new TypeError("expectedRevision is invalid");
  if (command.expectedRevision !== current.revision) {
    const error = new Error("task execution revision conflict");
    error.name = "TaskExecutionRevisionConflictError";
    error.code = "REVISION_CONFLICT";
    error.expectedRevision = command.expectedRevision;
    error.actualRevision = current.revision;
    throw error;
  }
  if (current.revision === Number.MAX_SAFE_INTEGER) throw new RangeError("revision limit reached");
  const now = timestamp(command.now, "now");
  const nowMs = Date.parse(now);
  if (nowMs <= Date.parse(current.updatedAt)) throw new TypeError("now must be later than updatedAt");
  if (TERMINAL.has(current.status)) throw new TypeError("terminal execution cannot transition");
  const action = command.action;
  const actionFields = {
    claim: ["action", "expectedRevision", "now", "workerId", "leaseExpiresAt"],
    start: ["action", "expectedRevision", "now", "workerId"],
    heartbeat: ["action", "expectedRevision", "now", "workerId", "leaseExpiresAt"],
    succeed: ["action", "expectedRevision", "now", "workerId"],
    fail: ["action", "expectedRevision", "now", "workerId", "failureCode", "retryable", "retryAt"],
    reclaim_expired: ["action", "expectedRevision", "now", "retryAt"],
    cancel: ["action", "expectedRevision", "now", "workerId"]
  };
  const allowed = actionFields[action];
  if (!allowed) throw new TypeError("action is invalid");
  for (const key of Reflect.ownKeys(command)) {
    if (!allowed.includes(key)) throw new TypeError("command contains a field not valid for this action");
  }
  const next = { ...current, revision: current.revision + 1, updatedAt: now };
  const requireWorker = () => {
    const workerId = text(command.workerId, "workerId");
    if (current.workerId !== workerId) throw new TypeError("worker lease owner mismatch");
  };
  if (action === "claim") {
    if (current.status !== "queued" && current.status !== "retry_wait") throw new TypeError("only queued or retry_wait executions can be claimed");
    if (current.status === "retry_wait" && nowMs < Date.parse(current.retryAt)) throw new TypeError("retry is not due");
    const workerId = text(command.workerId, "workerId");
    const leaseExpiresAt = timestamp(command.leaseExpiresAt, "leaseExpiresAt");
    const leaseMs = Date.parse(leaseExpiresAt) - nowMs;
    if (leaseMs <= 0 || leaseMs > MAX_LEASE_MS) throw new TypeError("lease duration must be greater than zero and at most 15 minutes");
    next.status = "claimed"; next.attempt += 1; next.workerId = workerId; next.leaseExpiresAt = leaseExpiresAt;
    next.retryAt = null; next.startedAt = null; next.finishedAt = null; next.failureCode = null;
  } else if (action === "start") {
    if (current.status !== "claimed") throw new TypeError("only claimed executions can start");
    requireWorker();
    if (nowMs >= Date.parse(current.leaseExpiresAt)) throw new TypeError("worker lease has expired");
    next.status = "running"; next.startedAt = now;
  } else if (action === "heartbeat") {
    if (current.status !== "claimed" && current.status !== "running") throw new TypeError("only leased executions can heartbeat");
    requireWorker();
    if (nowMs >= Date.parse(current.leaseExpiresAt)) throw new TypeError("worker lease has expired");
    const leaseExpiresAt = timestamp(command.leaseExpiresAt, "leaseExpiresAt");
    const leaseMs = Date.parse(leaseExpiresAt) - nowMs;
    if (leaseMs <= 0 || leaseMs > MAX_LEASE_MS || Date.parse(leaseExpiresAt) <= Date.parse(current.leaseExpiresAt)) throw new TypeError("heartbeat must extend the lease by at most 15 minutes");
    next.leaseExpiresAt = leaseExpiresAt;
  } else if (action === "succeed") {
    if (current.status !== "running") throw new TypeError("only running executions can succeed");
    requireWorker();
    if (nowMs >= Date.parse(current.leaseExpiresAt)) throw new TypeError("worker lease has expired");
    next.status = "succeeded"; next.workerId = null; next.leaseExpiresAt = null; next.finishedAt = now;
  } else if (action === "fail") {
    if (current.status !== "running" && current.status !== "claimed") throw new TypeError("only claimed or running executions can fail");
    requireWorker();
    if (nowMs >= Date.parse(current.leaseExpiresAt)) throw new TypeError("expired lease must be reclaimed, not failed by its former worker");
    const failureCode = text(command.failureCode, "failureCode", 100);
    if (typeof command.retryable !== "boolean") throw new TypeError("retryable must be boolean");
    next.workerId = null; next.leaseExpiresAt = null; next.startedAt = null; next.failureCode = null;
    if (command.retryable && current.attempt < current.maxAttempts) {
      const retryAt = timestamp(command.retryAt, "retryAt");
      const delay = Date.parse(retryAt) - nowMs;
      if (delay <= 0 || delay > MAX_RETRY_MS) throw new TypeError("retryAt must be within the next 24 hours");
      next.status = "retry_wait"; next.retryAt = retryAt;
    } else {
      next.status = "failed"; next.retryAt = null; next.failureCode = failureCode; next.finishedAt = now;
    }
  } else if (action === "reclaim_expired") {
    if (current.status !== "claimed" && current.status !== "running") throw new TypeError("only leased executions can be reclaimed");
    if (nowMs < Date.parse(current.leaseExpiresAt)) throw new TypeError("worker lease has not expired");
    next.workerId = null; next.leaseExpiresAt = null; next.startedAt = null;
    if (current.attempt < current.maxAttempts) {
      const retryAt = timestamp(command.retryAt, "retryAt");
      const delay = Date.parse(retryAt) - nowMs;
      if (delay <= 0 || delay > MAX_RETRY_MS) throw new TypeError("retryAt must be within the next 24 hours");
      next.status = "retry_wait"; next.retryAt = retryAt;
    } else {
      next.status = "failed"; next.retryAt = null; next.failureCode = "LEASE_EXPIRED"; next.finishedAt = now;
    }
  } else if (action === "cancel") {
    if (current.status === "claimed" || current.status === "running") {
      requireWorker();
      if (nowMs >= Date.parse(current.leaseExpiresAt)) throw new TypeError("worker lease has expired");
    }
    next.status = "cancelled"; next.workerId = null; next.leaseExpiresAt = null;
    next.retryAt = null; next.startedAt = null; next.finishedAt = now; next.failureCode = null;
  } else {
    throw new TypeError("action is invalid");
  }
  return validateRecord(next);
}
