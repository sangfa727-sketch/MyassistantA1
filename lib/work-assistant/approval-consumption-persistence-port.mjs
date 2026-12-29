import { consumeApprovalEvidence } from "./approval-consumption-contract.mjs";

const INPUT_KEYS = ["version", "record", "expectedRevision", "operationId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "now"];
const REQUEST_KEYS = ["version", "approvalId", "requestId", "expectedRevision", "operationId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "now", "record"];
const RESULT_KEYS = ["version", "status", "approvalId", "tenantId", "expectedRevision", "operationId", "payloadDigest", "record"];
const STATUSES = new Set(["consumed", "duplicate", "revision_conflict", "replay_rejected", "binding_mismatch", "approval_expired_or_not_yet_valid", "not_found"]);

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
    const descriptor = Object.getOwnPropertyDescriptor(current, "consumeApproval");
    if (descriptor) {
      if (!("value" in descriptor)) throw new TypeError("adapter.consumeApproval must not be an accessor");
      if (typeof descriptor.value !== "function") throw new TypeError("adapter.consumeApproval must be a function");
      return descriptor.value;
    }
    current = Object.getPrototypeOf(current);
  }
  throw new TypeError("adapter.consumeApproval is required");
}
function normalizeCommand(input) {
  plain(input, INPUT_KEYS, "approval consumption command");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw new TypeError("expectedRevision is invalid");
  // Reuse the deterministic domain contract for strict input, record, time and binding validation.
  consumeApprovalEvidence(input);
  const record = input.record;
  const resource = Object.freeze({ type: record.resource.type, id: record.resource.id });
  return {
    version: 1,
    approvalId: record.approvalId,
    requestId: record.requestId,
    expectedRevision: input.expectedRevision,
    operationId: input.operationId,
    actorId: input.actorId,
    tenantId: input.tenantId,
    taskId: input.taskId,
    capabilityId: input.capabilityId,
    effect: input.effect,
    resource,
    payloadDigest: input.payloadDigest,
    now: input.now,
    record: Object.freeze({ ...record, resource })
  };
}
function validateResult(request, input) {
  plain(input, RESULT_KEYS, "approval consumption result");
  if (input.version !== 1 || !STATUSES.has(input.status)) throw new TypeError("approval consumption result version or status is invalid");
  if (input.approvalId !== request.approvalId || input.tenantId !== request.tenantId ||
      input.expectedRevision !== request.expectedRevision || input.operationId !== request.operationId ||
      input.payloadDigest !== request.payloadDigest) {
    throw new TypeError("approval consumption result binding does not match request");
  }
  if (input.status === "not_found") {
    if (input.record !== null) throw new TypeError("not_found result must not include a record");
    return { version: 1, status: input.status, approvalId: input.approvalId, tenantId: input.tenantId,
      expectedRevision: input.expectedRevision, operationId: input.operationId, payloadDigest: input.payloadDigest, record: null };
  }
  const check = consumeApprovalEvidence({
    version: 1,
    record: input.record,
    expectedRevision: request.expectedRevision,
    operationId: request.operationId,
    actorId: request.actorId,
    tenantId: request.tenantId,
    taskId: request.taskId,
    capabilityId: request.capabilityId,
    effect: request.effect,
    resource: request.resource,
    payloadDigest: request.payloadDigest,
    now: request.now
  });
  const expectedCheck = input.status === "consumed" ? "duplicate" : input.status;
  if (check.status !== expectedCheck) throw new TypeError("approval consumption result record does not support its reported status");
  if (input.record.approvalId !== request.approvalId || (input.status !== "binding_mismatch" && input.record.tenantId !== request.tenantId)) {
    throw new TypeError("approval consumption result record scope does not match request");
  }
  if (input.status === "consumed" && (input.record.status !== "consumed" ||
      input.record.revision !== request.expectedRevision + 1 ||
      input.record.operationId !== request.operationId ||
      input.record.consumedPayloadDigest !== request.payloadDigest)) {
    throw new TypeError("consumed result is not bound to the expected single-use transition");
  }
  if (input.status === "duplicate" && (input.record.status !== "consumed" ||
      input.record.operationId !== request.operationId ||
      input.record.consumedPayloadDigest !== request.payloadDigest)) {
    throw new TypeError("duplicate result is not bound to the original operation");
  }
  return {
    version: 1, status: input.status, approvalId: input.approvalId, tenantId: input.tenantId,
    expectedRevision: input.expectedRevision, operationId: input.operationId,
    payloadDigest: input.payloadDigest, record: input.record
  };
}

/** Validate a durable approval-consumption adapter without invoking it. */
export function validateApprovalConsumptionAdapter(adapter) {
  if (adapter === null || typeof adapter !== "object" || Array.isArray(adapter)) throw new TypeError("adapter must be an object");
  const descriptor = Object.getOwnPropertyDescriptor(adapter, "version");
  if (!descriptor || !("value" in descriptor) || descriptor.value !== 1) {
    throw new TypeError("adapter.version must be an own data property equal to 1");
  }
  methodOf(adapter);
  return { version: 1, supportedOperations: ["atomic_approval_consumption"] };
}

/**
 * Perform exactly one durable consume operation. The adapter must atomically enforce tenant,
 * approval identity, status, expected revision, operation ID and payload digest. No retry occurs.
 */
export async function consumeApprovalEvidenceDurably(adapter, commandInput) {
  validateApprovalConsumptionAdapter(adapter);
  const request = normalizeCommand(commandInput);
  const frozenRequest = Object.freeze({ ...request, resource: Object.freeze({ ...request.resource }) });
  const result = await methodOf(adapter).call(adapter, frozenRequest);
  return validateResult(frozenRequest, result);
}
