import { evaluateExecutionAuthorization } from "./execution-authorization-gate.mjs";
import { transitionTaskExecutionDurably } from "./task-execution-persistence-port.mjs";
import { dispatchAuthorizedTask } from "./authorized-task-dispatch-port.mjs";

const KEYS = ["version", "authorizationInput", "executionRecord", "executionExpectedRevision", "workerId", "leaseExpiresAt", "now", "taskExecutionAdapter", "approvalConsumptionRecord", "approvalConsumptionExpectedRevision", "approvalConsumptionAdapter", "dispatcher"];

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const d = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!d || !keys.includes(key) || !d.enumerable || !("value" in d)) throw new TypeError(label + " contains an unsupported field or accessor");
  }
}
function timestamp(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(Date.parse(value)).toISOString().slice(0, 19) + "Z" !== value) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return value;
}

/**
 * Coordinate one pre-authorized running execution through a durable lease heartbeat,
 * single-use approval consumption (when required), and one dispatch attempt.
 *
 * The heartbeat CAS is a checkpoint, not a transaction spanning approval storage and dispatch.
 * Ambiguous outcomes must be reconciled with the same executionId, operationId and idempotencyKey.
 * No stage is automatically retried.
 */
export async function coordinateDurableExecution(input) {
  plain(input, KEYS, "durable execution coordinator input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const now = timestamp(input.now, "now");
  const leaseExpiresAt = timestamp(input.leaseExpiresAt, "leaseExpiresAt");
  if (Date.parse(leaseExpiresAt) <= Date.parse(now)) throw new TypeError("leaseExpiresAt must be after now");
  if (input.authorizationInput?.now !== now) throw new TypeError("authorization time must match coordinator time");

  // Authorization is checked before any persistence write.
  const authorization = evaluateExecutionAuthorization(input.authorizationInput);
  if (!authorization.authorized) return { status: "blocked", stage: "authorization", reason: authorization.status, authorization };

  if (authorization.approvalStatus === "approved" && !input.approvalConsumptionAdapter) {
    return { status: "blocked", stage: "approval_persistence", reason: "durable_approval_adapter_required" };
  }

  const record = input.executionRecord;
  plain(record, ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "idempotencyKey", "status", "attempt", "maxAttempts", "revision", "createdAt", "updatedAt", "retryAt", "workerId", "leaseExpiresAt", "startedAt", "finishedAt", "failureCode"], "executionRecord");
  plain(record.resource, ["type", "id"], "executionRecord.resource");
  if (record.status !== "running" || record.workerId !== input.workerId) {
    return { status: "blocked", stage: "execution_precondition", reason: "running_worker_lease_required" };
  }
  for (const key of ["actorId", "tenantId", "taskId", "capabilityId", "effect", "payloadDigest"]) {
    if (authorization[key] !== record[key]) return { status: "blocked", stage: "authorization_binding", reason: "execution_authorization_mismatch" };
  }
  if (authorization.resource.type !== record.resource?.type || authorization.resource.id !== record.resource?.id) {
    return { status: "blocked", stage: "authorization_binding", reason: "execution_authorization_mismatch" };
  }
  if (!Number.isSafeInteger(input.executionExpectedRevision) || input.executionExpectedRevision !== record.revision) {
    throw new TypeError("executionExpectedRevision must match executionRecord.revision");
  }

  const heartbeatOperationId = record.executionId + ":dispatch-lease:" + (record.revision + 1);
  let checkpoint;
  try {
    checkpoint = await transitionTaskExecutionDurably(input.taskExecutionAdapter, {
      version: 1,
      record,
      expectedRevision: input.executionExpectedRevision,
      operationId: heartbeatOperationId,
      command: { action: "heartbeat", expectedRevision: input.executionExpectedRevision, now, workerId: input.workerId, leaseExpiresAt }
    });
  } catch (error) {
    const wrapped = new Error(error instanceof Error ? error.message : "task execution persistence outcome unknown", { cause: error });
    wrapped.stage = "execution_persistence";
    wrapped.executionId = record.executionId;
    wrapped.operationId = heartbeatOperationId;
    wrapped.payloadDigest = record.payloadDigest;
    wrapped.idempotencyKey = record.idempotencyKey;
    wrapped.expectedRevision = input.executionExpectedRevision;
    throw wrapped;
  }
  if (checkpoint.status !== "applied" && checkpoint.status !== "duplicate") {
    return { status: "blocked", stage: "execution_persistence", reason: checkpoint.status, executionPersistence: checkpoint };
  }

  const dispatchExecution = {
    version: 1, executionId: checkpoint.record.executionId, actorId: checkpoint.record.actorId,
    tenantId: checkpoint.record.tenantId, taskId: checkpoint.record.taskId,
    capabilityId: checkpoint.record.capabilityId, effect: checkpoint.record.effect,
    resource: checkpoint.record.resource, payloadDigest: checkpoint.record.payloadDigest,
    idempotencyKey: checkpoint.record.idempotencyKey, status: checkpoint.record.status,
    attempt: checkpoint.record.attempt, revision: checkpoint.record.revision,
    workerId: checkpoint.record.workerId, leaseExpiresAt: checkpoint.record.leaseExpiresAt
  };
  try {
    const dispatch = await dispatchAuthorizedTask(input.dispatcher, {
      version: 1, authorizationInput: input.authorizationInput, execution: dispatchExecution,
      approvalConsumptionRecord: input.approvalConsumptionRecord ?? null,
      approvalConsumptionExpectedRevision: input.approvalConsumptionExpectedRevision,
      approvalConsumptionAdapter: input.approvalConsumptionAdapter ?? null,
      now
    });
    if (dispatch.status !== "dispatched") {
      return { status: "blocked", stage: "dispatch", reason: dispatch.reason, executionPersistence: checkpoint, dispatch };
    }
    return { status: "dispatched", executionId: record.executionId, idempotencyKey: record.idempotencyKey,
      executionPersistence: checkpoint, dispatch };
  } catch (error) {
    const wrapped = new Error(error instanceof Error ? error.message : "durable execution dispatch failed", { cause: error });
    wrapped.executionPersistence = checkpoint;
    if (error?.approvalConsumption) wrapped.approvalConsumption = error.approvalConsumption;
    wrapped.executionId = record.executionId;
    wrapped.idempotencyKey = record.idempotencyKey;
    throw wrapped;
  }
}
