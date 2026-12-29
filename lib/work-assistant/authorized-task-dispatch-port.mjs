import { evaluateExecutionAuthorization } from "./execution-authorization-gate.mjs";
import { consumeApprovalEvidence } from "./approval-consumption-contract.mjs";
import { consumeApprovalEvidenceDurably, validateApprovalConsumptionAdapter } from "./approval-consumption-persistence-port.mjs";

const EXECUTION_KEYS = ["version", "executionId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "idempotencyKey", "status", "attempt", "revision", "workerId", "leaseExpiresAt"];

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const d = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!d || !keys.includes(key) || !d.enumerable || !("value" in d)) throw new TypeError(label + " contains an unsupported field or accessor");
  }
}
function text(value, label, max = 200) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const result = value.normalize("NFC").trim();
  if (!result || result.length > max || [...result].some((character) => { const code = character.codePointAt(0); return code < 32 || code === 127; })) throw new TypeError(label + " is invalid");
  return result;
}
function timestamp(value, label) {
  const result = text(value, label, 20);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(result) ||
      !Number.isFinite(Date.parse(result)) || new Date(Date.parse(result)).toISOString().slice(0, 19) + "Z" !== result) {
    throw new TypeError(label + " must be UTC ISO timestamp (seconds precision)");
  }
  return result;
}
function ownData(value, key, label) {
  if (value === null || typeof value !== "object") throw new TypeError(label + " must be an object");
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new TypeError(label + " must be an own data property");
  return descriptor.value;
}
function methodOf(dispatcher) {
  let current = dispatcher;
  while (current !== null) {
    const d = Object.getOwnPropertyDescriptor(current, "dispatch");
    if (d) {
      if (!("value" in d) || typeof d.value !== "function") throw new TypeError("dispatcher.dispatch must be a data-method");
      return d.value;
    }
    current = Object.getPrototypeOf(current);
  }
  throw new TypeError("dispatcher.dispatch is required");
}
function normalizeExecution(input, now) {
  plain(input, EXECUTION_KEYS, "execution");
  if (input.version !== 1 || input.status !== "running") throw new TypeError("execution must be a version 1 running record");
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 1 || input.attempt > 10) throw new TypeError("execution.attempt is invalid");
  if (!Number.isSafeInteger(input.revision) || input.revision < 1) throw new TypeError("execution.revision is invalid");
  const leaseExpiresAt = timestamp(input.leaseExpiresAt, "execution.leaseExpiresAt");
  if (Date.parse(now) >= Date.parse(leaseExpiresAt)) throw new TypeError("execution worker lease has expired");
  plain(input.resource, ["type", "id"], "execution.resource");
  return {
    version: 1, executionId: text(input.executionId, "execution.executionId"),
    actorId: text(input.actorId, "execution.actorId"), tenantId: text(input.tenantId, "execution.tenantId"),
    taskId: text(input.taskId, "execution.taskId"), capabilityId: text(input.capabilityId, "execution.capabilityId"),
    effect: input.effect, resource: { type: text(input.resource.type, "execution.resource.type", 80), id: text(input.resource.id, "execution.resource.id") },
    payloadDigest: text(input.payloadDigest, "execution.payloadDigest", 64).toLowerCase(),
    idempotencyKey: text(input.idempotencyKey, "execution.idempotencyKey"),
    attempt: input.attempt, revision: input.revision, workerId: text(input.workerId, "execution.workerId"), leaseExpiresAt
  };
}

/** Validate a dispatch port without invoking it. Implementations must enforce server-side policy and durable idempotency. */
export function validateTaskDispatcher(dispatcher) {
  if (dispatcher === null || typeof dispatcher !== "object" || Array.isArray(dispatcher)) throw new TypeError("dispatcher must be an object");
  const d = Object.getOwnPropertyDescriptor(dispatcher, "version");
  if (!d || !("value" in d) || d.value !== 1) throw new TypeError("dispatcher.version must be an own data property equal to 1");
  methodOf(dispatcher);
  return { version: 1, supportedOperations: ["authorized_task_dispatch"] };
}

/**
 * Authorize, consume the exact approval once, then dispatch one already-running task.
 * The executionId is the immutable approval-consumption operationId. A duplicate consumption
 * may be dispatched again only with the same execution/idempotency binding for adapter reconciliation.
 * This pure contract does not persist the consumed snapshot or provide cross-process atomicity.
 */
export async function dispatchAuthorizedTask(dispatcher, input) {
  validateTaskDispatcher(dispatcher);
  plain(input, ["version", "authorizationInput", "execution", "approvalConsumptionRecord", "approvalConsumptionExpectedRevision", "approvalConsumptionAdapter", "now"], "dispatch input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const now = timestamp(input.now, "now");
  const execution = normalizeExecution(input.execution, now);
  plain(input.authorizationInput, ["version", "identity", "membership", "requestedScope", "capabilityCatalog", "action", "permissionRequest", "approvalRecord", "now"], "authorization input");
  if (input.authorizationInput.now !== now) throw new TypeError("authorization time must exactly match dispatch time");
  const authorization = evaluateExecutionAuthorization(input.authorizationInput);
  if (!authorization.authorized) return { status: "blocked", reason: authorization.status, authorization };
  for (const key of ["actorId", "tenantId", "taskId", "capabilityId", "effect", "payloadDigest"]) {
    if (authorization[key] !== execution[key]) return { status: "blocked", reason: "execution_authorization_mismatch" };
  }
  if (authorization.resource.type !== execution.resource.type || authorization.resource.id !== execution.resource.id) {
    return { status: "blocked", reason: "execution_authorization_mismatch" };
  }

  let approvalConsumption = null;
  if (authorization.approvalStatus === "approved") {
    if (input.approvalConsumptionRecord === null || input.approvalConsumptionRecord === undefined) {
      return { status: "blocked", reason: "approval_consumption_required" };
    }
    const snapshot = input.approvalConsumptionRecord;
    const approval = input.authorizationInput.approvalRecord;
    if (ownData(snapshot, "approvalId", "approval consumption record") !== approval.approvalId ||
        ownData(snapshot, "requestId", "approval consumption record") !== approval.requestId) {
      return { status: "blocked", reason: "approval_consumption_evidence_mismatch" };
    }
    const expectedRevision = input.approvalConsumptionExpectedRevision;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new TypeError("approvalConsumptionExpectedRevision is invalid");
    let consumed;
    if (input.approvalConsumptionAdapter !== undefined && input.approvalConsumptionAdapter !== null) {
      validateApprovalConsumptionAdapter(input.approvalConsumptionAdapter);
      consumed = await consumeApprovalEvidenceDurably(input.approvalConsumptionAdapter, {
        version: 1, record: snapshot, expectedRevision,
        operationId: execution.executionId,
        actorId: execution.actorId, tenantId: execution.tenantId, taskId: execution.taskId,
        capabilityId: execution.capabilityId, effect: execution.effect, resource: execution.resource,
        payloadDigest: execution.payloadDigest, now
      });
    } else {
      consumed = consumeApprovalEvidence({
        version: 1, record: snapshot, expectedRevision,
        operationId: execution.executionId,
        actorId: execution.actorId, tenantId: execution.tenantId, taskId: execution.taskId,
        capabilityId: execution.capabilityId, effect: execution.effect, resource: execution.resource,
        payloadDigest: execution.payloadDigest, now
      });
    }
    if (consumed.status !== "consumed" && consumed.status !== "duplicate") {
      return { status: "blocked", reason: "approval_consumption_" + consumed.status, approvalConsumption: consumed };
    }
    approvalConsumption = Object.freeze({ status: consumed.status, record: Object.freeze({ ...consumed.record, resource: Object.freeze({ ...consumed.record.resource }) }) });
  } else if (input.approvalConsumptionRecord !== null && input.approvalConsumptionRecord !== undefined) {
    return { status: "blocked", reason: "unexpected_approval_consumption_record" };
  }

  const request = Object.freeze({
    version: 1, ...execution,
    resource: Object.freeze({ ...execution.resource }),
    authorization: Object.freeze({ ...authorization, resource: Object.freeze({ ...authorization.resource }) }),
    approvalConsumption
  });
  try {
    const result = await methodOf(dispatcher).call(dispatcher, request);
    plain(result, ["version", "status", "executionId", "idempotencyKey", "dispatchId"], "dispatch result");
    if (result.version !== 1 || result.status !== "accepted" ||
        result.executionId !== execution.executionId || result.idempotencyKey !== execution.idempotencyKey) {
      throw new TypeError("dispatcher returned an invalid or mismatched result");
    }
    return {
      status: "dispatched", executionId: execution.executionId,
      idempotencyKey: execution.idempotencyKey, dispatchId: text(result.dispatchId, "dispatch result.dispatchId"),
      approvalConsumption
    };
  } catch (error) {
    if (approvalConsumption) {
      const wrapped = new Error(error instanceof Error ? error.message : "dispatcher failed after approval consumption", { cause: error });
      wrapped.approvalConsumption = approvalConsumption;
      throw wrapped;
    }
    throw error;
  }
}
