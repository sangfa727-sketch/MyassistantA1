const EFFECTS = new Set(["read_only", "draft_write", "external_action", "financial_action", "destructive"]);
const APPROVAL_LEVELS = new Set(["none", "user_confirmation", "elevated_confirmation"]);
const DECISIONS = new Set(["approved", "denied"]);
const REQUEST_KEYS = ["version", "requestId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "approvalLevel", "resource", "payloadDigest", "createdAt", "expiresAt"];
const RESOURCE_KEYS = ["type", "id"];
const APPROVAL_KEYS = ["version", "approvalId", "requestId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "approvalLevel", "resource", "payloadDigest", "decision", "approverId", "decidedAt", "expiresAt"];
const MAX_EVIDENCE_WINDOW_MS = 24 * 60 * 60 * 1000;

function assertDataObject(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}

function text(value, label, max = 160) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const result = value.normalize("NFC").trim();
  if (!result || result.length > max || /[\u0000-\u001F\u007F]/u.test(result)) throw new TypeError(label + " is invalid");
  return result;
}

function timestamp(value, label) {
  const result = text(value, label, 20);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(result) ||
      !Number.isFinite(Date.parse(result)) || new Date(Date.parse(result)).toISOString().slice(0, 19) + "Z" !== result) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return result;
}

function resource(value) {
  assertDataObject(value, RESOURCE_KEYS, "resource");
  return { type: text(value.type, "resource.type", 80), id: text(value.id, "resource.id", 160) };
}

function digest(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) throw new TypeError("payloadDigest must be a SHA-256 hex digest");
  return value.toLowerCase();
}

function effect(value) {
  if (!EFFECTS.has(value)) throw new TypeError("effect is invalid");
  return value;
}

function approvalLevel(value) {
  if (!APPROVAL_LEVELS.has(value)) throw new TypeError("approvalLevel is invalid");
  return value;
}

function assertWindow(createdAt, expiresAt, label) {
  const duration = Date.parse(expiresAt) - Date.parse(createdAt);
  if (duration <= 0) throw new TypeError(label + " expiry must be after its creation time");
  if (duration > MAX_EVIDENCE_WINDOW_MS) throw new TypeError(label + " validity window must not exceed 24 hours");
}

/** Validate a request envelope. It is a claim to be checked against trusted runtime identity and policy. */
export function validatePermissionRequest(input) {
  assertDataObject(input, REQUEST_KEYS, "permission request");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const createdAt = timestamp(input.createdAt, "createdAt");
  const expiresAt = timestamp(input.expiresAt, "expiresAt");
  assertWindow(createdAt, expiresAt, "request");
  const result = {
    version: 1,
    requestId: text(input.requestId, "requestId", 100),
    actorId: text(input.actorId, "actorId"),
    tenantId: text(input.tenantId, "tenantId"),
    taskId: text(input.taskId, "taskId", 100),
    capabilityId: text(input.capabilityId, "capabilityId", 100),
    effect: effect(input.effect),
    approvalLevel: approvalLevel(input.approvalLevel),
    resource: resource(input.resource),
    payloadDigest: digest(input.payloadDigest),
    createdAt,
    expiresAt
  };
  if (result.effect === "read_only" && result.approvalLevel !== "none") throw new TypeError("read_only requests must use approvalLevel none");
  if ((result.effect === "financial_action" || result.effect === "destructive") && result.approvalLevel !== "elevated_confirmation") {
    throw new TypeError("financial and destructive requests require elevated_confirmation");
  }
  if (result.effect !== "read_only" && result.approvalLevel === "none") throw new TypeError("non-read_only requests require approval");
  return result;
}

/** Validate an approval record. Validation does not establish who authenticated the approver. */
export function validateApprovalRecord(input) {
  assertDataObject(input, APPROVAL_KEYS, "approval record");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!DECISIONS.has(input.decision)) throw new TypeError("decision is invalid");
  const decidedAt = timestamp(input.decidedAt, "decidedAt");
  const expiresAt = timestamp(input.expiresAt, "expiresAt");
  assertWindow(decidedAt, expiresAt, "approval");
  return {
    version: 1,
    approvalId: text(input.approvalId, "approvalId", 100),
    requestId: text(input.requestId, "requestId", 100),
    actorId: text(input.actorId, "actorId"),
    tenantId: text(input.tenantId, "tenantId"),
    taskId: text(input.taskId, "taskId", 100),
    capabilityId: text(input.capabilityId, "capabilityId", 100),
    effect: effect(input.effect),
    approvalLevel: approvalLevel(input.approvalLevel),
    resource: resource(input.resource),
    payloadDigest: digest(input.payloadDigest),
    decision: input.decision,
    approverId: text(input.approverId, "approverId"),
    decidedAt,
    expiresAt
  };
}

/**
 * Check whether an approval record is bound to the exact proposed action.
 * This is evidence matching only, not authorization or proof of authenticated identity.
 */
export function evaluateApprovalBinding(requestInput, approvalInput, nowInput) {
  const request = validatePermissionRequest(requestInput);
  const now = timestamp(nowInput, "now");
  if (Date.parse(now) < Date.parse(request.createdAt)) return { status: "request_not_yet_valid", matched: false };
  if (Date.parse(now) >= Date.parse(request.expiresAt)) return { status: "request_expired", matched: false };
  if (request.approvalLevel === "none") return { status: "not_required", matched: true };
  if (approvalInput === null || approvalInput === undefined) return { status: "approval_required", matched: false };
  const approval = validateApprovalRecord(approvalInput);
  const fields = ["requestId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "approvalLevel", "payloadDigest"];
  if (fields.some((key) => approval[key] !== request[key]) ||
      approval.resource.type !== request.resource.type || approval.resource.id !== request.resource.id) {
    return { status: "approval_mismatch", matched: false };
  }
  if (Date.parse(approval.decidedAt) < Date.parse(request.createdAt)) {
    return { status: "approval_predates_request", matched: false };
  }
  if (Date.parse(approval.decidedAt) > Date.parse(now) || Date.parse(approval.expiresAt) <= Date.parse(now)) {
    return { status: "approval_expired_or_not_yet_valid", matched: false };
  }
  if (request.approvalLevel === "elevated_confirmation" && approval.approverId === request.actorId) {
    return { status: "independent_approver_required", matched: false };
  }
  if (approval.decision === "denied") return { status: "denied", matched: true };
  return { status: "approved", matched: true };
}
