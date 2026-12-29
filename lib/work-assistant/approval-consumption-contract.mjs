import { validateApprovalRecord } from "./permission-approval-contract.mjs";

const EFFECTS = new Set(["read_only", "draft_write", "external_action", "financial_action", "destructive"]);
const RECORD_KEYS = ["version", "approvalId", "requestId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "approverId", "decidedAt", "expiresAt", "status", "revision", "consumedAt", "operationId", "consumedPayloadDigest"];
const INPUT_KEYS = ["version", "approvalRecord", "now"];
const COMMAND_KEYS = ["version", "record", "expectedRevision", "operationId", "actorId", "tenantId", "taskId", "capabilityId", "effect", "resource", "payloadDigest", "now"];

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
function text(value, label, max = 160) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const result = value.normalize("NFC").trim();
  if (!result || result.length > max || [...result].some((c) => { const n = c.codePointAt(0); return n < 32 || n === 127; })) {
    throw new TypeError(label + " is invalid");
  }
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
function digest(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) throw new TypeError("payloadDigest must be a SHA-256 hex digest");
  return value.toLowerCase();
}
function resource(value) {
  plain(value, ["type", "id"], "resource");
  return { type: text(value.type, "resource.type", 80), id: text(value.id, "resource.id") };
}
function validateRecord(input) {
  plain(input, RECORD_KEYS, "approval consumption record");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (input.status !== "available" && input.status !== "consumed") throw new TypeError("status is invalid");
  if (!Number.isSafeInteger(input.revision) || input.revision < 1) throw new TypeError("revision is invalid");
  const consumed = input.status === "consumed";
  const consumptionValues = [input.consumedAt, input.operationId, input.consumedPayloadDigest];
  const allPresent = consumptionValues.every((value) => value !== null);
  const allAbsent = consumptionValues.every((value) => value === null);
  if ((consumed && !allPresent) || (!consumed && !allAbsent)) {
    throw new TypeError("consumption fields do not match status");
  }
  const decidedAt = timestamp(input.decidedAt, "decidedAt");
  const expiresAt = timestamp(input.expiresAt, "expiresAt");
  if (Date.parse(expiresAt) <= Date.parse(decidedAt)) throw new TypeError("expiresAt must be after decidedAt");
  const consumedAt = input.consumedAt === null ? null : timestamp(input.consumedAt, "consumedAt");
  if (consumed && input.revision < 2) throw new TypeError("consumed records must have an advanced revision");
  if (consumed && (Date.parse(consumedAt) < Date.parse(decidedAt) || Date.parse(consumedAt) >= Date.parse(expiresAt))) {
    throw new TypeError("consumedAt must fall within the approval validity window");
  }
  return {
    version: 1,
    approvalId: text(input.approvalId, "approvalId", 100),
    requestId: text(input.requestId, "requestId", 100),
    actorId: text(input.actorId, "actorId"),
    tenantId: text(input.tenantId, "tenantId"),
    taskId: text(input.taskId, "taskId", 100),
    capabilityId: text(input.capabilityId, "capabilityId", 100),
    effect: EFFECTS.has(input.effect) ? input.effect : (() => { throw new TypeError("effect is invalid"); })(),
    resource: resource(input.resource),
    payloadDigest: digest(input.payloadDigest),
    approverId: text(input.approverId, "approverId"),
    decidedAt,
    expiresAt,
    status: input.status,
    revision: input.revision,
    consumedAt,
    operationId: input.operationId === null ? null : text(input.operationId, "operationId", 200),
    consumedPayloadDigest: input.consumedPayloadDigest === null ? null : digest(input.consumedPayloadDigest)
  };
}

/** Create a single-use consumption snapshot from approved evidence. No persistence occurs. */
export function createApprovalConsumption(input) {
  plain(input, INPUT_KEYS, "approval consumption input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const approval = validateApprovalRecord(input.approvalRecord);
  const now = timestamp(input.now, "now");
  if (approval.decision !== "approved") throw new TypeError("only approved evidence can be consumed");
  if (Date.parse(now) < Date.parse(approval.decidedAt) || Date.parse(now) >= Date.parse(approval.expiresAt)) {
    throw new TypeError("approval evidence is not currently valid");
  }
  return validateRecord({
    version: 1,
    approvalId: approval.approvalId,
    requestId: approval.requestId,
    actorId: approval.actorId,
    tenantId: approval.tenantId,
    taskId: approval.taskId,
    capabilityId: approval.capabilityId,
    effect: approval.effect,
    resource: approval.resource,
    payloadDigest: approval.payloadDigest,
    approverId: approval.approverId,
    decidedAt: approval.decidedAt,
    expiresAt: approval.expiresAt,
    status: "available",
    revision: 1,
    consumedAt: null,
    operationId: null,
    consumedPayloadDigest: null
  });
}

/**
 * Consume approval evidence once for one exact tenant-scoped operation.
 * Repeating the same operationId and digest is idempotent; any other reuse is rejected.
 * A production store must enforce this transition atomically with a tenant-scoped unique key/CAS.
 */
export function consumeApprovalEvidence(input) {
  plain(input, COMMAND_KEYS, "approval consumption command");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const current = validateRecord(input.record);
  const operationId = text(input.operationId, "operationId", 200);
  const payloadDigest = digest(input.payloadDigest);
  const actionResource = resource(input.resource);
  const binding = {
    actorId: text(input.actorId, "actorId"),
    tenantId: text(input.tenantId, "tenantId"),
    taskId: text(input.taskId, "taskId", 100),
    capabilityId: text(input.capabilityId, "capabilityId", 100),
    effect: text(input.effect, "effect", 40),
    resource: actionResource,
    payloadDigest
  };
  if (binding.actorId !== current.actorId || binding.tenantId !== current.tenantId ||
      binding.taskId !== current.taskId || binding.capabilityId !== current.capabilityId ||
      binding.effect !== current.effect || binding.resource.type !== current.resource.type ||
      binding.resource.id !== current.resource.id || binding.payloadDigest !== current.payloadDigest) {
    return { status: "binding_mismatch", consumed: false, record: current };
  }
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw new TypeError("expectedRevision is invalid");
  // Resolve a committed operation by its immutable binding before applying the
  // original optimistic revision precondition; retries may carry the old revision.
  // Expiry only gates the first transition from available to consumed.
  if (current.status === "consumed") {
    if (current.operationId === operationId && current.consumedPayloadDigest === payloadDigest) {
      return { status: "duplicate", consumed: true, record: current };
    }
    return { status: "replay_rejected", consumed: false, record: current };
  }
  if (input.expectedRevision !== current.revision) {
    return { status: "revision_conflict", consumed: false, record: current };
  }
  const now = timestamp(input.now, "now");
  if (Date.parse(now) < Date.parse(current.decidedAt) || Date.parse(now) >= Date.parse(current.expiresAt)) {
    return { status: "approval_expired_or_not_yet_valid", consumed: false, record: current };
  }
  if (current.revision === Number.MAX_SAFE_INTEGER) throw new RangeError("revision limit reached");
  const next = validateRecord({
    ...current,
    status: "consumed",
    revision: current.revision + 1,
    consumedAt: now,
    operationId,
    consumedPayloadDigest: payloadDigest
  });
  return { status: "consumed", consumed: true, record: next };
}
