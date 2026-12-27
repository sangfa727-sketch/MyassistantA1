import { MathFoundationError } from "./decimal.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

const ACTIONS = new Set(["create", "post", "void", "reverse"]);
const PRINCIPAL_FIELDS = ["userId", "authenticated"];
const TARGET_FIELDS = ["tenantId", "bookId"];
const MEMBERSHIP_FIELDS = ["userId", "tenantId", "bookId", "status", "permissions"];
const REQUEST_FIELDS = ["principal", "target", "membership", "action"];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function deny(code, message) {
  throw new MathFoundationError(code, message);
}

function identifier(value, label) {
  if (typeof value !== "string" || !ID_RE.test(value)) {
    deny("INVALID_ACCOUNTING_AUTHORIZATION_INPUT", label + " must be a safe identifier.");
  }
  return value;
}

/**
 * Authorizes one journal lifecycle action using a server-verified principal
 * and a membership record fetched by a trusted server-side adapter.
 *
 * This pure contract does not authenticate principals or load memberships.
 * Never pass client-supplied identity/membership data; authenticate the
 * request and fetch membership inside the server trust boundary first.
 */
export function authorizeAccountingJournalAction(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    unexpectedCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    allowedFields: REQUEST_FIELDS,
    label: "authorization request"
  });
  const { principal, target, membership, action } = input;

  assertPlainDataObject(principal, {
    invalidCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    unexpectedCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    allowedFields: PRINCIPAL_FIELDS,
    label: "principal"
  });
  assertPlainDataObject(target, {
    invalidCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    unexpectedCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    allowedFields: TARGET_FIELDS,
    label: "target"
  });
  assertPlainDataObject(membership, {
    invalidCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    unexpectedCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    allowedFields: MEMBERSHIP_FIELDS,
    label: "membership"
  });

  if (principal.authenticated !== true) {
    deny("ACCOUNTING_AUTHENTICATION_REQUIRED", "A server-verified authenticated principal is required.");
  }
  const userId = identifier(principal.userId, "principal.userId");
  const tenantId = identifier(target.tenantId, "target.tenantId");
  const bookId = identifier(target.bookId, "target.bookId");

  if (!ACTIONS.has(action)) {
    deny("INVALID_ACCOUNTING_AUTHORIZATION_ACTION", "Action must be create, post, void, or reverse.");
  }

  if (membership.status !== "active") {
    deny("ACCOUNTING_MEMBERSHIP_INACTIVE", "An active accounting-book membership is required.");
  }
  const memberUserId = identifier(membership.userId, "membership.userId");
  const memberTenantId = identifier(membership.tenantId, "membership.tenantId");
  const memberBookId = identifier(membership.bookId, "membership.bookId");

  if (memberUserId !== userId) {
    deny("ACCOUNTING_MEMBERSHIP_USER_MISMATCH", "Membership does not belong to the authenticated principal.");
  }
  if (memberTenantId !== tenantId || memberBookId !== bookId) {
    deny("ACCOUNTING_MEMBERSHIP_SCOPE_MISMATCH", "Membership does not grant access to the requested tenant and book.");
  }

  assertDenseDataArray(membership.permissions, {
    invalidCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    label: "membership.permissions",
    maxLength: 32
  });
  const seen = new Set();
  for (const permission of membership.permissions) {
    if (typeof permission !== "string" || !ACTIONS.has(permission) || seen.has(permission)) {
      deny("INVALID_ACCOUNTING_AUTHORIZATION_INPUT", "Membership permissions must be unique supported lifecycle actions.");
    }
    seen.add(permission);
  }
  if (!seen.has(action)) {
    deny("ACCOUNTING_PERMISSION_DENIED", "Membership does not grant the requested journal action.");
  }

  return Object.freeze({
    ok: true,
    authorization: "a1-accounting-book-authorization-v1",
    action,
    trustedScope: Object.freeze({ tenantId, bookId, actorId: userId })
  });
}
