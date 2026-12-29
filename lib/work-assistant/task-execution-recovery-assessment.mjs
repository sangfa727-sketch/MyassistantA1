import { transitionTaskExecution, validateTaskExecutionRecord } from "./task-execution-contract.mjs";

const INPUT_KEYS = ["version", "record", "now", "observedEffectStatus", "retryAt"];
const RECORD_KEYS = ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "idempotencyKey", "status", "attempt", "maxAttempts", "revision", "createdAt", "updatedAt", "retryAt", "workerId", "leaseExpiresAt", "startedAt", "finishedAt", "failureCode"];
const EFFECT_STATUSES = new Set(["not_started", "not_accepted", "accepted", "completed", "unknown"]);
const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}
function utc(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(Date.parse(value)).toISOString().slice(0, 19) + "Z" !== value) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return value;
}

/**
 * Assess one durable task snapshot and return a recovery recommendation.
 * This function never persists, claims, dispatches, retries, or performs external effects.
 * observedEffectStatus must come from a trusted reconciliation adapter, not an LLM guess.
 */
export function assessTaskExecutionRecovery(input) {
  plain(input, INPUT_KEYS, "task execution recovery input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  plain(input.record, RECORD_KEYS, "task execution record");
  const record = validateTaskExecutionRecord(input.record);
  const now = utc(input.now, "now");
  if (!EFFECT_STATUSES.has(input.observedEffectStatus)) throw new TypeError("observedEffectStatus is invalid");

  const nowMs = Date.parse(now);
  const result = (decision, reason, extra = {}) => ({
    version: 1, decision, reason, executionId: record.executionId,
    actorId: record.actorId, tenantId: record.tenantId,
    expectedRevision: record.revision, observedAt: now, ...extra
  });

  // Validate the full snapshot without mutating it.
  if (!Number.isSafeInteger(record.revision) || record.revision < 1) throw new TypeError("record.revision is invalid");
  if (!Number.isSafeInteger(record.attempt) || !Number.isSafeInteger(record.maxAttempts) ||
      record.attempt < 0 || record.maxAttempts < 1 || record.attempt > record.maxAttempts) {
    throw new TypeError("record attempt bounds are invalid");
  }
  if (TERMINAL.has(record.status)) {
    return result("terminal", "execution_is_terminal");
  }
  if ((record.status === "queued" || record.status === "retry_wait") &&
      (input.observedEffectStatus === "unknown" || input.observedEffectStatus === "accepted" ||
       input.observedEffectStatus === "completed")) {
    return result("reconciliation_required", "external_effect_must_be_reconciled");
  }
  if (record.status === "queued") {
    return result("ready_to_claim", "execution_is_queued");
  }
  if (record.status === "retry_wait") {
    const retryAt = utc(record.retryAt, "record.retryAt");
    return nowMs < Date.parse(retryAt)
      ? result("wait_until_retry", "retry_not_due", { retryAt })
      : result("ready_to_claim", "retry_is_due", { retryAt });
  }
  if (record.status !== "claimed" && record.status !== "running") {
    throw new TypeError("record.status is invalid");
  }

  const leaseExpiresAt = utc(record.leaseExpiresAt, "record.leaseExpiresAt");
  if (nowMs < Date.parse(leaseExpiresAt)) {
    if (input.observedEffectStatus === "unknown" || input.observedEffectStatus === "accepted" ||
        input.observedEffectStatus === "completed") {
      return result("reconciliation_required", "external_effect_must_be_reconciled", { leaseExpiresAt });
    }
    return result("lease_active", "worker_lease_has_not_expired", { leaseExpiresAt });
  }

  // Never reclaim/requeue while an external effect may already have been accepted.
  if (input.observedEffectStatus === "unknown" || input.observedEffectStatus === "accepted" ||
      input.observedEffectStatus === "completed") {
    return result("reconciliation_required", "external_effect_must_be_reconciled", { leaseExpiresAt });
  }

  let command;
  if (record.attempt < record.maxAttempts) {
    const retryAt = utc(input.retryAt, "retryAt");
    const delay = Date.parse(retryAt) - nowMs;
    if (delay <= 0 || delay > 24 * 60 * 60 * 1000) {
      throw new TypeError("retryAt must be within the next 24 hours");
    }
    command = { action: "reclaim_expired", expectedRevision: record.revision, now, retryAt };
  } else {
    if (input.retryAt !== undefined) throw new TypeError("retryAt must be omitted when attempts are exhausted");
    command = { action: "reclaim_expired", expectedRevision: record.revision, now };
  }
  const proposedRecord = transitionTaskExecution(record, command);
  return result("reclaim_expired_lease", "lease_expired_and_external_effect_is_safe_to_retry", {
    leaseExpiresAt, command: Object.freeze({ ...command }), proposedRecord
  });
}
