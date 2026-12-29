import { evaluateActorTenantScope } from "./actor-tenant-scope-contract.mjs";
import { validateCapabilityCatalog } from "./capability-catalog-contract.mjs";
import { evaluateApprovalBinding, validatePermissionRequest } from "./permission-approval-contract.mjs";

const INPUT_KEYS = ["version", "identity", "membership", "requestedScope", "capabilityCatalog", "action", "permissionRequest", "approvalRecord", "now"];
const ACTION_KEYS = ["taskId", "capabilityId", "effect", "resource", "payloadDigest"];

function plain(value, keys, label) {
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

function digest(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) throw new TypeError("payloadDigest must be a SHA-256 hex digest");
  return value.toLowerCase();
}

function resource(value) {
  plain(value, ["type", "id"], "action.resource");
  return { type: text(value.type, "action.resource.type", 80), id: text(value.id, "action.resource.id") };
}

/**
 * Deterministic pre-dispatch authorization gate.
 * All identity and membership inputs must come from trusted server-side verifiers/stores.
 * A permitted result is a decision snapshot, not proof of cryptographic identity or a substitute
 * for rechecking policy, approval, resource ownership and tenant predicates immediately before effects.
 */
export function evaluateExecutionAuthorization(input) {
  plain(input, INPUT_KEYS, "execution authorization input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  plain(input.action, ACTION_KEYS, "action");
  const action = {
    taskId: text(input.action.taskId, "action.taskId", 100),
    capabilityId: text(input.action.capabilityId, "action.capabilityId", 100),
    effect: input.action.effect,
    resource: resource(input.action.resource),
    payloadDigest: digest(input.action.payloadDigest)
  };
  const catalog = validateCapabilityCatalog(input.capabilityCatalog);
  const capability = catalog.capabilities.find((item) => item.id === action.capabilityId);
  if (!capability) return { status: "capability_not_found", authorized: false };
  if (!capability.enabled) return { status: "capability_disabled", authorized: false };
  if (capability.effect !== action.effect) return { status: "capability_effect_mismatch", authorized: false };

  const scope = evaluateActorTenantScope(input.identity, input.membership, input.requestedScope, input.now);
  if (!scope.allowed) return { status: "actor_tenant_scope_blocked", authorized: false, reason: scope.status };
  if (scope.resource.type !== action.resource.type || scope.resource.id !== action.resource.id) {
    return { status: "resource_scope_mismatch", authorized: false };
  }

  const request = validatePermissionRequest(input.permissionRequest);
  if (request.actorId !== scope.actorId || request.tenantId !== scope.tenantId ||
      request.taskId !== action.taskId || request.capabilityId !== action.capabilityId ||
      request.effect !== action.effect || request.approvalLevel !== capability.approval ||
      request.resource.type !== action.resource.type || request.resource.id !== action.resource.id ||
      request.payloadDigest !== action.payloadDigest) {
    return { status: "permission_request_mismatch", authorized: false };
  }

  const approval = evaluateApprovalBinding(request, input.approvalRecord, input.now);
  if (!approval.matched || (approval.status !== "approved" && approval.status !== "not_required")) {
    return { status: "approval_blocked", authorized: false, reason: approval.status };
  }

  return {
    status: "authorized",
    authorized: true,
    actorId: scope.actorId,
    tenantId: scope.tenantId,
    sessionId: scope.sessionId,
    membershipId: scope.membershipId,
    role: scope.role,
    taskId: action.taskId,
    capabilityId: capability.id,
    effect: capability.effect,
    approvalLevel: capability.approval,
    resource: action.resource,
    payloadDigest: action.payloadDigest,
    approvalStatus: approval.status
  };
}
