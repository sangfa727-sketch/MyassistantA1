import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateActorTenantScope,
  validateRequestedActorScope,
  validateTenantMembership,
  validateTrustedActorIdentity
} from "../lib/work-assistant/actor-tenant-scope-contract.mjs";

const identity = (overrides = {}) => ({
  version: 1, issuer: "https://identity.example.test", audience: "assistant-a1",
  subjectId: "actor-1", tenantId: "tenant-a", sessionId: "session-1", tokenId: "token-1",
  issuedAt: "2026-12-28T10:00:00Z", authenticatedAt: "2026-12-28T10:00:01Z",
  expiresAt: "2026-12-28T10:15:00Z", ...overrides
});
const membership = (overrides = {}) => ({
  version: 1, membershipId: "membership-1", actorId: "actor-1", tenantId: "tenant-a",
  status: "active", role: "operator", validFrom: "2026-12-01T00:00:00Z",
  validUntil: "2027-01-01T00:00:00Z", ...overrides
});
const scope = (overrides = {}) => ({
  version: 1, actorId: "actor-1", tenantId: "tenant-a", sessionId: "session-1",
  resourceType: "work_context", resourceId: "ctx-1", ...overrides
});
const now = "2026-12-28T10:05:00Z";

test("accepts only a fully matching active actor, tenant, session and resource scope", () => {
  const result = evaluateActorTenantScope(identity(), membership(), scope(), now);
  assert.equal(result.status, "scope_matched");
  assert.equal(result.allowed, true);
  assert.deepEqual(result.resource, { type: "work_context", id: "ctx-1" });
});

test("rejects cross-tenant request even when the actor exists in another tenant", () => {
  assert.equal(evaluateActorTenantScope(identity(), membership(), scope({ tenantId: "tenant-b" }), now).status, "requested_tenant_mismatch");
  assert.equal(evaluateActorTenantScope(identity(), membership({ tenantId: "tenant-b" }), scope(), now).status, "identity_membership_tenant_mismatch");
});

test("rejects actor and session substitution", () => {
  assert.equal(evaluateActorTenantScope(identity(), membership(), scope({ actorId: "actor-evil" }), now).status, "requested_actor_mismatch");
  assert.equal(evaluateActorTenantScope(identity(), membership(), scope({ sessionId: "session-evil" }), now).status, "requested_session_mismatch");
  assert.equal(evaluateActorTenantScope(identity({ subjectId: "actor-evil" }), membership(), scope(), now).status, "membership_actor_mismatch");
});

test("rejects suspended and revoked memberships", () => {
  assert.equal(evaluateActorTenantScope(identity(), membership({ status: "suspended" }), scope(), now).status, "membership_not_active");
  assert.equal(evaluateActorTenantScope(identity(), membership({ status: "revoked" }), scope(), now).status, "membership_not_active");
});

test("enforces inclusive start and exclusive expiry boundaries", () => {
  assert.equal(evaluateActorTenantScope(identity(), membership({ validFrom: now }), scope(), now).status, "scope_matched");
  assert.equal(evaluateActorTenantScope(identity(), membership({ validUntil: now }), scope(), now).status, "membership_outside_validity_window");
  assert.equal(evaluateActorTenantScope(identity({ expiresAt: now }), membership(), scope(), now).status, "identity_expired");
  assert.equal(evaluateActorTenantScope(identity({ issuedAt: "2026-12-28T10:06:00Z", authenticatedAt: "2026-12-28T10:06:00Z" }), membership(), scope(), now).status, "identity_not_yet_valid");
  assert.equal(evaluateActorTenantScope(identity({ authenticatedAt: "2026-12-28T10:06:00Z" }), membership(), scope(), now).status, "identity_authentication_in_future");
});

test("validates identity and membership time windows and bounded token lifetime", () => {
  assert.throws(() => validateTrustedActorIdentity(identity({ expiresAt: "2026-12-29T10:00:00Z" })), /too long/);
  assert.throws(() => validateTrustedActorIdentity(identity({ authenticatedAt: "2026-12-28T09:59:59Z" })), /within/);
  assert.throws(() => validateTenantMembership(membership({ validUntil: "2026-12-01T00:00:00Z" })), /after/);
  assert.throws(() => validateTenantMembership(membership({ status: "pending" })), /status/);
});

test("rejects unknown fields and accessor properties without invoking getters", () => {
  assert.throws(() => validateTrustedActorIdentity({ ...identity(), verified: true }), /unsupported/);
  let invoked = false;
  const hostile = identity();
  Object.defineProperty(hostile, "subjectId", { enumerable: true, get() { invoked = true; return "attacker"; } });
  assert.throws(() => validateTrustedActorIdentity(hostile), /accessor/);
  assert.equal(invoked, false);
  assert.throws(() => validateTenantMembership({ ...membership(), isOwner: true }), /unsupported/);
  assert.throws(() => validateRequestedActorScope({ ...scope(), bypass: true }), /unsupported/);
});

test("returns isolated normalized data and preserves Unicode identifiers", () => {
  const input = scope({ resourceId: "လုပ်ငန်း-ၵၢၼ်-中文-ไทย" });
  const result = validateRequestedActorScope(input);
  result.resourceId = "tampered";
  assert.equal(input.resourceId, "လုပ်ငန်း-ၵၢၼ်-中文-ไทย");
});

test("rejects malformed timestamps, blank IDs and wrong versions", () => {
  assert.throws(() => validateTrustedActorIdentity(identity({ issuedAt: "2026-02-30T10:00:00Z" })), /issuedAt/);
  assert.throws(() => validateTrustedActorIdentity(identity({ subjectId: " " })), /subjectId/);
  assert.throws(() => validateTenantMembership(membership({ version: 2 })), /version/);
  assert.throws(() => validateRequestedActorScope(scope({ resourceType: "" })), /resourceType/);
});

test("does not treat a caller-provided tenant or actor field as authenticated identity", () => {
  const forgedScope = scope({ actorId: "actor-1", tenantId: "tenant-a" });
  const trustedIdentity = identity({ subjectId: "actor-2", tenantId: "tenant-b" });
  const trustedMembership = membership({ actorId: "actor-2", tenantId: "tenant-b" });
  assert.equal(evaluateActorTenantScope(trustedIdentity, trustedMembership, forgedScope, now).status, "requested_actor_mismatch");
});
