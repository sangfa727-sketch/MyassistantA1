import test from "node:test";
import assert from "node:assert/strict";
import { evaluateExecutionAuthorization } from "../lib/work-assistant/execution-authorization-gate.mjs";

const now = "2026-12-28T10:04:00Z";
const digest = "a".repeat(64);
const identity = {
  version: 1, issuer: "https://auth.example.test", audience: "a1-api", subjectId: "user-1",
  tenantId: "tenant-a", sessionId: "session-1", tokenId: "token-1",
  issuedAt: "2026-12-28T09:00:00Z", authenticatedAt: "2026-12-28T09:00:00Z",
  expiresAt: "2026-12-28T11:00:00Z"
};
const membership = {
  version: 1, membershipId: "membership-1", actorId: "user-1", tenantId: "tenant-a",
  status: "active", role: "owner", validFrom: "2026-12-01T00:00:00Z", validUntil: "2027-01-01T00:00:00Z"
};
const action = {
  taskId: "pay-invoice", capabilityId: "payment.submit", effect: "financial_action",
  resource: { type: "invoice", id: "inv-9" }, payloadDigest: digest
};
const capability = {
  id: "payment.submit", name: "Submit payment", description: "Submit an approved invoice payment",
  intents: ["transaction"], effect: "financial_action", approval: "elevated_confirmation", enabled: true
};
const permissionRequest = {
  version: 1, requestId: "req-001", actorId: "user-1", tenantId: "tenant-a", taskId: "pay-invoice",
  capabilityId: "payment.submit", effect: "financial_action", approvalLevel: "elevated_confirmation",
  resource: { type: "invoice", id: "inv-9" }, payloadDigest: digest,
  createdAt: "2026-12-28T10:00:00Z", expiresAt: "2026-12-28T10:10:00Z"
};
const approvalRecord = {
  version: 1, approvalId: "approval-1", requestId: "req-001", actorId: "user-1", tenantId: "tenant-a",
  taskId: "pay-invoice", capabilityId: "payment.submit", effect: "financial_action",
  approvalLevel: "elevated_confirmation", resource: { type: "invoice", id: "inv-9" },
  payloadDigest: digest, decision: "approved", approverId: "manager-1",
  decidedAt: "2026-12-28T10:02:00Z", expiresAt: "2026-12-28T10:08:00Z"
};
const base = (overrides = {}) => ({
  version: 1, identity, membership,
  requestedScope: { version: 1, actorId: "user-1", tenantId: "tenant-a", sessionId: "session-1", resourceType: "invoice", resourceId: "inv-9" },
  capabilityCatalog: { version: 1, capabilities: [capability] },
  action, permissionRequest, approvalRecord, now, ...overrides
});

test("authorizes only when verified scope, enabled capability, exact action and approval all bind", () => {
  const result = evaluateExecutionAuthorization(base());
  assert.equal(result.status, "authorized");
  assert.equal(result.authorized, true);
  assert.equal(result.actorId, "user-1");
  assert.equal(result.tenantId, "tenant-a");
  assert.equal(result.approvalStatus, "approved");
});

test("blocks inactive membership and cross-tenant identity/scope substitution", () => {
  assert.equal(evaluateExecutionAuthorization(base({ membership: { ...membership, status: "suspended" } })).reason, "membership_not_active");
  assert.equal(evaluateExecutionAuthorization(base({ requestedScope: { ...base().requestedScope, tenantId: "tenant-b" } })).reason, "requested_tenant_mismatch");
  assert.equal(evaluateExecutionAuthorization(base({ identity: { ...identity, tenantId: "tenant-b" } })).reason, "identity_membership_tenant_mismatch");
});

test("blocks missing, disabled and effect-mismatched capabilities", () => {
  assert.equal(evaluateExecutionAuthorization(base({ capabilityCatalog: { version: 1, capabilities: [] } })).status, "capability_not_found");
  assert.equal(evaluateExecutionAuthorization(base({ capabilityCatalog: { version: 1, capabilities: [{ ...capability, enabled: false }] } })).status, "capability_disabled");
  assert.equal(evaluateExecutionAuthorization(base({ action: { ...action, effect: "draft_write" } })).status, "capability_effect_mismatch");
});

test("blocks action resource mismatch and exact permission binding substitutions", () => {
  assert.equal(evaluateExecutionAuthorization(base({ action: { ...action, resource: { type: "invoice", id: "inv-10" } } })).status, "resource_scope_mismatch");
  assert.equal(evaluateExecutionAuthorization(base({ permissionRequest: { ...permissionRequest, taskId: "other-task" } })).status, "permission_request_mismatch");
  assert.equal(evaluateExecutionAuthorization(base({ permissionRequest: { ...permissionRequest, payloadDigest: "b".repeat(64) } })).status, "permission_request_mismatch");
  assert.equal(evaluateExecutionAuthorization(base({ permissionRequest: { ...permissionRequest, capabilityId: "other.capability" } })).status, "permission_request_mismatch");
});

test("blocks missing, denied, expired and self-approved elevated evidence", () => {
  assert.equal(evaluateExecutionAuthorization(base({ approvalRecord: null })).reason, "approval_required");
  assert.equal(evaluateExecutionAuthorization(base({ approvalRecord: { ...approvalRecord, decision: "denied" } })).reason, "denied");
  assert.equal(evaluateExecutionAuthorization(base({ approvalRecord: { ...approvalRecord, approverId: "user-1" } })).reason, "independent_approver_required");
  assert.equal(evaluateExecutionAuthorization(base({ approvalRecord: { ...approvalRecord, expiresAt: now } })).reason, "approval_expired_or_not_yet_valid");
});

test("read-only capability can pass without an approval record", () => {
  const readOnly = {
    id: "invoice.read", name: "Read invoice", description: "Read invoice details",
    intents: ["information"], effect: "read_only", approval: "none", enabled: true
  };
  const readAction = { ...action, capabilityId: "invoice.read", effect: "read_only" };
  const readRequest = { ...permissionRequest, capabilityId: "invoice.read", effect: "read_only", approvalLevel: "none" };
  const result = evaluateExecutionAuthorization(base({
    capabilityCatalog: { version: 1, capabilities: [readOnly] },
    action: readAction, permissionRequest: readRequest, approvalRecord: null
  }));
  assert.equal(result.status, "authorized");
  assert.equal(result.approvalStatus, "not_required");
});

test("rejects malformed envelopes, unknown keys and accessor properties without invoking getters", () => {
  assert.throws(() => evaluateExecutionAuthorization({ ...base(), bypass: true }), /unsupported field/);
  let invoked = false;
  const hostile = base({ action: { ...action } });
  Object.defineProperty(hostile.action, "taskId", { enumerable: true, get() { invoked = true; return "attacker"; } });
  assert.throws(() => evaluateExecutionAuthorization(hostile), /accessor/);
  assert.equal(invoked, false);
  assert.throws(() => evaluateExecutionAuthorization({ ...base(), version: 2 }), /version/);
});

test("returns deterministic decisions without mutating caller-owned inputs", () => {
  const input = base();
  const before = structuredClone(input);
  const first = evaluateExecutionAuthorization(input);
  const second = evaluateExecutionAuthorization(input);
  assert.deepEqual(first, second);
  assert.deepEqual(input, before);
});
