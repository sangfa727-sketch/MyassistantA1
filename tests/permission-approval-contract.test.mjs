import test from "node:test";
import assert from "node:assert/strict";
import { evaluateApprovalBinding, validateApprovalRecord, validatePermissionRequest } from "../lib/work-assistant/permission-approval-contract.mjs";

const request = (overrides = {}) => ({
  version: 1, requestId: "req-001", actorId: "user-1", tenantId: "tenant-a", taskId: "pay-invoice",
  capabilityId: "payment.submit", effect: "financial_action", approvalLevel: "elevated_confirmation",
  resource: { type: "invoice", id: "inv-9" }, payloadDigest: "a".repeat(64),
  createdAt: "2026-12-28T10:00:00Z", expiresAt: "2026-12-28T10:10:00Z", ...overrides
});
const approval = (overrides = {}) => ({
  version: 1, approvalId: "approval-1", requestId: "req-001", actorId: "user-1", tenantId: "tenant-a",
  taskId: "pay-invoice", capabilityId: "payment.submit", effect: "financial_action",
  approvalLevel: "elevated_confirmation", resource: { type: "invoice", id: "inv-9" },
  payloadDigest: "a".repeat(64), decision: "approved", approverId: "manager-1",
  decidedAt: "2026-12-28T10:02:00Z", expiresAt: "2026-12-28T10:08:00Z", ...overrides
});
const now = "2026-12-28T10:04:00Z";

test("validates and isolates a permission request envelope", () => {
  const input = request();
  const result = validatePermissionRequest(input);
  result.resource.id = "changed";
  assert.equal(input.resource.id, "inv-9");
});

test("bounds request and approval evidence validity windows to 24 hours", () => {
  assert.throws(() => validatePermissionRequest(request({ expiresAt: "2026-12-29T10:00:01Z" })), /must not exceed 24 hours/);
  assert.throws(() => validateApprovalRecord(approval({ expiresAt: "2026-12-29T10:02:01Z" })), /must not exceed 24 hours/);
});

test("requires explicit elevated approval metadata for financial and destructive effects", () => {
  assert.throws(() => validatePermissionRequest(request({ approvalLevel: "user_confirmation" })), /require elevated/);
  assert.throws(() => validatePermissionRequest(request({ effect: "draft_write", approvalLevel: "none" })), /require approval/);
  assert.throws(() => validatePermissionRequest(request({ effect: "read_only", approvalLevel: "user_confirmation" })), /read_only/);
});

test("rejects unknown fields, malformed digest, invalid windows and accessors without invoking them", () => {
  assert.throws(() => validatePermissionRequest({ ...request(), authorized: true }), /unsupported field/);
  assert.throws(() => validatePermissionRequest(request({ payloadDigest: "not-a-digest" })), /SHA-256/);
  assert.throws(() => validatePermissionRequest(request({ expiresAt: "2026-12-28T10:00:00Z" })), /expiry/);
  let invoked = false;
  const hostile = request();
  Object.defineProperty(hostile, "actorId", { enumerable: true, get() { invoked = true; return "attacker"; } });
  assert.throws(() => validatePermissionRequest(hostile), /accessor/);
  assert.equal(invoked, false);
});

test("requires approval for write and external actions and accepts exact matching elevated evidence", () => {
  assert.equal(evaluateApprovalBinding(request(), approval(), now).status, "approved");
  assert.equal(evaluateApprovalBinding(request({ effect: "draft_write", approvalLevel: "user_confirmation" }), null, now).status, "approval_required");
});

test("does not accept approval for a different actor, tenant, task, capability, resource or payload", () => {
  for (const patch of [
    { actorId: "other-user" }, { tenantId: "tenant-b" }, { taskId: "other-task" },
    { capabilityId: "other.capability" }, { resource: { type: "invoice", id: "inv-10" } },
    { payloadDigest: "b".repeat(64) }
  ]) {
    assert.equal(evaluateApprovalBinding(request(), approval(patch), now).status, "approval_mismatch");
  }
});

test("requires a distinct approver for elevated confirmation", () => {
  assert.equal(evaluateApprovalBinding(request(), approval({ approverId: "user-1" }), now).status, "independent_approver_required");
});

test("distinguishes denied, expired, future and expired-request evidence", () => {
  assert.equal(evaluateApprovalBinding(request(), approval({ decision: "denied" }), now).status, "denied");
  assert.equal(evaluateApprovalBinding(request(), approval({ expiresAt: now }), now).status, "approval_expired_or_not_yet_valid");
  assert.equal(evaluateApprovalBinding(request(), approval({ decidedAt: "2026-12-28T10:05:00Z" }), now).status, "approval_expired_or_not_yet_valid");
  assert.equal(evaluateApprovalBinding(request(), approval({ decidedAt: "2026-12-28T09:59:59Z" }), now).status, "approval_predates_request");
  assert.equal(evaluateApprovalBinding(request({ expiresAt: now }), approval(), now).status, "request_expired");
  assert.equal(evaluateApprovalBinding(request({ createdAt: "2026-12-28T10:05:00Z", expiresAt: "2026-12-28T10:15:00Z" }), approval(), now).status, "request_not_yet_valid");
});

test("read-only requests do not require approval evidence", () => {
  const readOnly = request({ effect: "read_only", approvalLevel: "none" });
  assert.deepEqual(evaluateApprovalBinding(readOnly, null, now), { status: "not_required", matched: true });
});

test("approval records reject malformed fields and return isolated nested scope", () => {
  const input = approval();
  const result = validateApprovalRecord(input);
  result.resource.id = "tampered";
  assert.equal(input.resource.id, "inv-9");
  assert.throws(() => validateApprovalRecord({ ...approval(), permissionGranted: true }), /unsupported field/);
});
