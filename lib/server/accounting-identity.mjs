import { MathFoundationError } from "../math-foundation/decimal.mjs";
import { assertPlainDataObject } from "../math-foundation/input-validation.mjs";
import { authorizeAccountingJournalAction } from "../math-foundation/accounting-authorization.mjs";

const INPUT_FIELDS = ["getSessionUserId", "loadMembership", "target", "action"];
const TARGET_FIELDS = ["tenantId", "bookId"];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function fail(code, message) {
  throw new MathFoundationError(code, message);
}

function validateIdentifier(value, label) {
  if (typeof value !== "string" || !ID_RE.test(value)) {
    fail("INVALID_ACCOUNTING_AUTHORIZATION_INPUT", label + " must be a safe identifier.");
  }
  return value;
}

/**
 * Resolve an accounting principal exclusively from a server-side session
 * reader, load the matching tenant/book membership, then authorize one action.
 *
 * getSessionUserId must call the server-side identity provider (for Neon Auth,
 * auth.getSession()) and return only the verified user ID or null. It must
 * never read identity from request JSON, headers supplied by the caller, or
 * an anonymous A1 chat-session cookie.
 *
 * loadMembership must query trusted server-side records by the supplied scope.
 * Never accept a membership record from the browser.
 */
export async function resolveAccountingJournalAuthorization(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    unexpectedCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    allowedFields: INPUT_FIELDS,
    label: "accounting identity resolver input"
  });

  const { getSessionUserId, loadMembership, target, action } = input;
  if (typeof getSessionUserId !== "function" || typeof loadMembership !== "function") {
    fail("INVALID_ACCOUNTING_AUTHORIZATION_INPUT", "Trusted server-side identity and membership readers are required.");
  }

  assertPlainDataObject(target, {
    invalidCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    unexpectedCode: "INVALID_ACCOUNTING_AUTHORIZATION_INPUT",
    allowedFields: TARGET_FIELDS,
    label: "accounting target"
  });
  const tenantId = validateIdentifier(target.tenantId, "target.tenantId");
  const bookId = validateIdentifier(target.bookId, "target.bookId");
  if (!["create", "post", "void", "reverse"].includes(action)) {
    fail("INVALID_ACCOUNTING_AUTHORIZATION_ACTION", "Action must be create, post, void, or reverse.");
  }

  let userId;
  try {
    userId = await getSessionUserId();
  } catch {
    fail("ACCOUNTING_AUTHENTICATION_UNAVAILABLE", "The authentication provider could not verify the current session.");
  }
  if (userId === null || userId === undefined || userId === "") {
    fail("ACCOUNTING_AUTHENTICATION_REQUIRED", "A signed-in user is required for accounting actions.");
  }
  validateIdentifier(userId, "authenticated user ID");

  let membership;
  try {
    membership = await loadMembership(Object.freeze({ userId, tenantId, bookId }));
  } catch {
    fail("ACCOUNTING_MEMBERSHIP_UNAVAILABLE", "Accounting membership could not be verified.");
  }
  if (membership === null || membership === undefined) {
    fail("ACCOUNTING_MEMBERSHIP_NOT_FOUND", "No accounting-book membership exists for this user and scope.");
  }

  return authorizeAccountingJournalAction({
    principal: { userId, authenticated: true },
    target: { tenantId, bookId },
    membership,
    action
  });
}
