import { transitionTaskExecution } from "./task-execution-contract.mjs";

const INPUT_KEYS = ["version", "record", "expectedRevision", "operationId", "command"];
const REQUEST_KEYS = ["version", "executionId", "actorId", "tenantId", "expectedRevision", "operationId", "payloadDigest", "idempotencyKey", "record", "command"];
const RESULT_KEYS = ["version", "status", "executionId", "actorId", "tenantId", "expectedRevision", "operationId", "payloadDigest", "idempotencyKey", "record"];
const STATUSES = new Set(["applied", "duplicate", "revision_conflict", "not_found"]);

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
function methodOf(adapter) {
  let current = adapter;
  while (current !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(current, "transitionExecution");
    if (descriptor) {
      if (!("value" in descriptor)) throw new TypeError("adapter.transitionExecution must not be an accessor");
      if (typeof descriptor.value !== "function") throw new TypeError("adapter.transitionExecution must be a function");
      return descriptor.value;
    }
    current = Object.getPrototypeOf(current);
  }
  throw new TypeError("adapter.transitionExecution is required");
}
function normalize(input) {
  plain(input, INPUT_KEYS, "task execution persistence command");
  if (input.version !== 1) throw new TypeError("version must be 1");
  plain(input.record, ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "idempotencyKey", "status", "attempt", "maxAttempts", "revision", "createdAt", "updatedAt", "retryAt", "workerId", "leaseExpiresAt", "startedAt", "finishedAt", "failureCode"], "task execution record");
  plain(input.command, ["action", "expectedRevision", "now", "workerId", "leaseExpiresAt", "retryAt", "failureCode", "retryable"], "task execution transition");
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 ||
      input.expectedRevision !== input.record.revision) throw new TypeError("expectedRevision must match the supplied record revision");
  if (typeof input.operationId !== "string" || !input.operationId.trim() || input.operationId.length > 200) throw new TypeError("operationId is invalid");
  if (input.command.expectedRevision !== input.expectedRevision) throw new TypeError("transition expectedRevision must match persistence expectedRevision");

  // Run the deterministic domain transition before contacting the adapter.
  const expectedRecord = transitionTaskExecution(input.record, input.command);
  const record = Object.freeze({ ...input.record, resource: Object.freeze({ ...input.record.resource }) });
  const command = Object.freeze({ ...input.command });
  return {
    request: Object.freeze({
      version: 1, executionId: input.record.executionId, actorId: input.record.actorId,
      tenantId: input.record.tenantId, expectedRevision: input.expectedRevision,
      operationId: input.operationId, payloadDigest: input.record.payloadDigest,
      idempotencyKey: input.record.idempotencyKey, record, command
    }),
    expectedRecord
  };
}
function sameRecord(actual, expected) {
  const keys = ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "payloadDigest", "idempotencyKey", "status", "attempt", "maxAttempts", "revision", "createdAt", "updatedAt", "retryAt", "workerId", "leaseExpiresAt", "startedAt", "finishedAt", "failureCode"];
  for (const key of keys) if (actual[key] !== expected[key]) return false;
  return actual.resource?.type === expected.resource.type && actual.resource?.id === expected.resource.id;
}
function validateResult(request, expectedRecord, input) {
  plain(input, RESULT_KEYS, "task execution persistence result");
  if (input.version !== 1 || !STATUSES.has(input.status)) throw new TypeError("task execution persistence result version or status is invalid");
  for (const key of ["executionId", "actorId", "tenantId", "expectedRevision", "operationId", "payloadDigest", "idempotencyKey"]) {
    if (input[key] !== request[key]) throw new TypeError("task execution persistence result binding does not match request");
  }
  if (input.status === "not_found") {
    if (input.record !== null) throw new TypeError("not_found result must not include a record");
    return { ...input, record: null };
  }
  plain(input.record, ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "idempotencyKey", "status", "attempt", "maxAttempts", "revision", "createdAt", "updatedAt", "retryAt", "workerId", "leaseExpiresAt", "startedAt", "finishedAt", "failureCode"], "returned task execution record");
  plain(input.record.resource, ["type", "id"], "returned task execution resource");
  if (input.status === "applied" || input.status === "duplicate") {
    if (!sameRecord(input.record, expectedRecord)) throw new TypeError("persisted execution record does not match the requested deterministic transition");
  } else if (input.status === "revision_conflict") {
    if (input.record.executionId !== request.executionId || input.record.tenantId !== request.tenantId ||
        input.record.actorId !== request.actorId || input.record.revision <= request.expectedRevision) {
      throw new TypeError("revision_conflict record does not prove a newer scoped revision");
    }
  }
  return { ...input, record: input.record };
}

/** Validate a durable task-execution adapter without invoking its operation. */
export function validateTaskExecutionPersistenceAdapter(adapter) {
  if (adapter === null || typeof adapter !== "object" || Array.isArray(adapter)) throw new TypeError("adapter must be an object");
  const descriptor = Object.getOwnPropertyDescriptor(adapter, "version");
  if (!descriptor || !("value" in descriptor) || descriptor.value !== 1) {
    throw new TypeError("adapter.version must be an own data property equal to 1");
  }
  methodOf(adapter);
  return { version: 1, supportedOperations: ["atomic_task_execution_transition"] };
}

/**
 * Persist exactly one validated lifecycle transition. The adapter must atomically enforce
 * actor/tenant scope, revision CAS, immutable execution identity, and operation idempotency.
 * No retry is performed; ambiguous outcomes must be reconciled with the same operationId.
 */
export async function transitionTaskExecutionDurably(adapter, input) {
  validateTaskExecutionPersistenceAdapter(adapter);
  const { request, expectedRecord } = normalize(input);
  const result = await methodOf(adapter).call(adapter, request);
  return validateResult(request, expectedRecord, result);
}
