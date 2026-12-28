const IDENTITY_KEYS = ["version", "issuer", "audience", "subjectId", "tenantId", "sessionId", "tokenId", "issuedAt", "authenticatedAt", "expiresAt"];
const MEMBERSHIP_KEYS = ["version", "membershipId", "actorId", "tenantId", "status", "role", "validFrom", "validUntil"];
const SCOPE_KEYS = ["version", "actorId", "tenantId", "sessionId", "resourceType", "resourceId"];
const MEMBERSHIP_STATUSES = new Set(["active", "suspended", "revoked"]);
const MAX_TOKEN_WINDOW_MS = 24 * 60 * 60 * 1000;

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

function cleanText(value, label, max = 160) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const result = value.normalize("NFC").trim();
  if (!result || result.length > max || /[\\u0000-\\u001F\\u007F]/u.test(result)) throw new TypeError(label + " is invalid");
  return result;
}

function timestamp(value, label) {
  const result = cleanText(value, label, 20);
  if (!/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/u.test(result) ||
      !Number.isFinite(Date.parse(result)) ||
      new Date(Date.parse(result)).toISOString().slice(0, 19) + "Z" !== result) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return result;
}

function assertWindow(start, end, label, maxDuration = Number.MAX_SAFE_INTEGER) {
  const duration = Date.parse(end) - Date.parse(start);
  if (duration <= 0) throw new TypeError(label + " end must be after its start");
  if (duration > maxDuration) throw new TypeError(label + " validity window is too long");
}

/**
 * Validate identity claims produced by a trusted authentication verifier.
 * This function validates shape and consistency only; it does not verify signatures,
 * credentials, issuer trust, revocation, or token authenticity.
 */
export function validateTrustedActorIdentity(input) {
  assertDataObject(input, IDENTITY_KEYS, "actor identity");
  if (input.version !== 1) throw new TypeError("identity version must be 1");
  const issuedAt = timestamp(input.issuedAt, "issuedAt");
  const authenticatedAt = timestamp(input.authenticatedAt, "authenticatedAt");
  const expiresAt = timestamp(input.expiresAt, "expiresAt");
  assertWindow(issuedAt, expiresAt, "identity", MAX_TOKEN_WINDOW_MS);
  if (Date.parse(authenticatedAt) < Date.parse(issuedAt) || Date.parse(authenticatedAt) > Date.parse(expiresAt)) {
    throw new TypeError("authenticatedAt must be within the identity validity window");
  }
  return {
    version: 1,
    issuer: cleanText(input.issuer, "issuer", 300),
    audience: cleanText(input.audience, "audience", 300),
    subjectId: cleanText(input.subjectId, "subjectId"),
    tenantId: cleanText(input.tenantId, "tenantId"),
    sessionId: cleanText(input.sessionId, "sessionId"),
    tokenId: cleanText(input.tokenId, "tokenId"),
    issuedAt,
    authenticatedAt,
    expiresAt
  };
}

/** Validate a tenant membership record fetched from a trusted server-side membership store. */
export function validateTenantMembership(input) {
  assertDataObject(input, MEMBERSHIP_KEYS, "tenant membership");
  if (input.version !== 1) throw new TypeError("membership version must be 1");
  if (!MEMBERSHIP_STATUSES.has(input.status)) throw new TypeError("membership status is invalid");
  const validFrom = timestamp(input.validFrom, "validFrom");
  const validUntil = timestamp(input.validUntil, "validUntil");
  assertWindow(validFrom, validUntil, "membership");
  return {
    version: 1,
    membershipId: cleanText(input.membershipId, "membershipId"),
    actorId: cleanText(input.actorId, "actorId"),
    tenantId: cleanText(input.tenantId, "tenantId"),
    status: input.status,
    role: cleanText(input.role, "role", 80),
    validFrom,
    validUntil
  };
}

/** Validate the requested actor/tenant/session/resource scope. These values are untrusted request claims. */
export function validateRequestedActorScope(input) {
  assertDataObject(input, SCOPE_KEYS, "requested scope");
  if (input.version !== 1) throw new TypeError("scope version must be 1");
  return {
    version: 1,
    actorId: cleanText(input.actorId, "actorId"),
    tenantId: cleanText(input.tenantId, "tenantId"),
    sessionId: cleanText(input.sessionId, "sessionId"),
    resourceType: cleanText(input.resourceType, "resourceType", 80),
    resourceId: cleanText(input.resourceId, "resourceId")
  };
}

/**
 * Evaluate identity, membership, and requested resource scope before any tenant data access.
 * Inputs must originate from a verified server-side identity and trusted membership lookup.
 * A matching result is a deterministic scope decision, not a substitute for resource-level policy.
 */
export function evaluateActorTenantScope(identityInput, membershipInput, scopeInput, nowInput) {
  const identity = validateTrustedActorIdentity(identityInput);
  const membership = validateTenantMembership(membershipInput);
  const scope = validateRequestedActorScope(scopeInput);
  const now = timestamp(nowInput, "now");
  const nowMs = Date.parse(now);

  if (nowMs < Date.parse(identity.issuedAt)) return { status: "identity_not_yet_valid", allowed: false };
  if (Date.parse(identity.authenticatedAt) > nowMs) return { status: "identity_authentication_in_future", allowed: false };
  if (nowMs >= Date.parse(identity.expiresAt)) return { status: "identity_expired", allowed: false };
  if (identity.subjectId !== membership.actorId) return { status: "membership_actor_mismatch", allowed: false };
  if (identity.tenantId !== membership.tenantId) return { status: "identity_membership_tenant_mismatch", allowed: false };
  if (membership.status !== "active") return { status: "membership_not_active", allowed: false };
  if (nowMs < Date.parse(membership.validFrom) || nowMs >= Date.parse(membership.validUntil)) {
    return { status: "membership_outside_validity_window", allowed: false };
  }
  if (scope.actorId !== identity.subjectId) return { status: "requested_actor_mismatch", allowed: false };
  if (scope.tenantId !== identity.tenantId) return { status: "requested_tenant_mismatch", allowed: false };
  if (scope.sessionId !== identity.sessionId) return { status: "requested_session_mismatch", allowed: false };
  return {
    status: "scope_matched",
    allowed: true,
    actorId: identity.subjectId,
    tenantId: identity.tenantId,
    sessionId: identity.sessionId,
    membershipId: membership.membershipId,
    role: membership.role,
    resource: { type: scope.resourceType, id: scope.resourceId }
  };
}
