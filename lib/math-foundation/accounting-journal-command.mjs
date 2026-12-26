import { MathFoundationError } from "./decimal.mjs";
import { canonicalizeAccountingJson, digestAccountingCommand } from "./accounting-canonical.mjs";

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const IDEMPOTENCY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;
const COMMAND_TYPES = new Set([
  "journal-created",
  "journal-posted",
  "journal-voided",
  "journal-reversed"
]);
const COMMAND_FIELDS = new Set(["idempotencyKey", "type", "journalId", "payload"]);
const SCOPE_FIELDS = new Set(["tenantId", "bookId", "actorId"]);

function fail(code, message) {
  throw new MathFoundationError(code, message);
}

function validateRecord(value, label, allowedFields) {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    fail("INVALID_ACCOUNTING_COMMAND", label + " must be a plain object.");
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail("INVALID_ACCOUNTING_COMMAND", label + " cannot contain symbol properties.");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_ACCOUNTING_COMMAND", label + " must contain enumerable data properties only.");
    }
    if (allowedFields && !allowedFields.has(key)) {
      fail("UNEXPECTED_ACCOUNTING_COMMAND_FIELD", "Unexpected " + label + " field: " + key + ".");
    }
  }
}

function requiredIdentifier(value, label) {
  if (typeof value !== "string" || !ID_RE.test(value)) {
    fail("INVALID_ACCOUNTING_COMMAND_IDENTIFIER", label + " must be a 1-128 character safe identifier.");
  }
  return value;
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Builds an immutable, provider-neutral accounting command envelope.
 *
 * IMPORTANT: trustedScope must be constructed by a server-side authentication
 * and authorization layer after verifying the actor's access to the book.
 * This function validates shape only; it cannot authenticate or authorize.
 * Always authorize before looking up or returning an idempotency outcome.
 */
export function createAccountingJournalCommand({ trustedScope, command } = {}) {
  validateRecord(trustedScope, "trustedScope", SCOPE_FIELDS);
  for (const field of SCOPE_FIELDS) {
    if (!Object.hasOwn(trustedScope, field)) {
      fail("MISSING_ACCOUNTING_COMMAND_SCOPE", "Missing trusted scope field: " + field + ".");
    }
  }
  const tenantId = requiredIdentifier(trustedScope.tenantId, "tenantId");
  const bookId = requiredIdentifier(trustedScope.bookId, "bookId");
  const actorId = requiredIdentifier(trustedScope.actorId, "actorId");

  validateRecord(command, "command", COMMAND_FIELDS);
  for (const field of COMMAND_FIELDS) {
    if (!Object.hasOwn(command, field)) {
      fail("MISSING_ACCOUNTING_COMMAND_FIELD", "Missing command field: " + field + ".");
    }
  }

  const { idempotencyKey, type, journalId, payload } = command;
  if (typeof idempotencyKey !== "string" || !IDEMPOTENCY_RE.test(idempotencyKey)) {
    fail("INVALID_ACCOUNTING_IDEMPOTENCY_KEY", "idempotencyKey must be a 16-128 character safe identifier.");
  }
  if (!COMMAND_TYPES.has(type)) {
    fail("INVALID_ACCOUNTING_COMMAND_TYPE", "Unsupported accounting journal command type.");
  }
  requiredIdentifier(journalId, "journalId");
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    fail("INVALID_ACCOUNTING_COMMAND_PAYLOAD", "payload must be a plain JSON object.");
  }

  let payloadSnapshot;
  try {
    payloadSnapshot = JSON.parse(canonicalizeAccountingJson(payload));
  } catch (error) {
    fail("INVALID_ACCOUNTING_COMMAND_PAYLOAD", "payload: " + (error instanceof Error ? error.message : "value is not canonical JSON."));
  }

  if (type === "journal-created" &&
      (!payloadSnapshot.entry || payloadSnapshot.entry.entryId !== journalId)) {
    fail("ACCOUNTING_COMMAND_JOURNAL_ID_MISMATCH", "Create command journalId must match payload.entry.entryId.");
  }
  if (type === "journal-posted" && Object.keys(payloadSnapshot).length !== 0) {
    fail("INVALID_ACCOUNTING_COMMAND_PAYLOAD", "Post command payload must be empty.");
  }
  if (type === "journal-voided" &&
      (typeof payloadSnapshot.reason !== "string" || !payloadSnapshot.reason.trim() || payloadSnapshot.reason.length > 250 ||
       Object.keys(payloadSnapshot).some(key => key !== "reason"))) {
    fail("INVALID_ACCOUNTING_COMMAND_PAYLOAD", "Void command payload requires only a 1-250 character reason.");
  }
  if (type === "journal-reversed" &&
      (typeof payloadSnapshot.reversalEntryId !== "string" ||
       !ID_RE.test(payloadSnapshot.reversalEntryId) ||
       payloadSnapshot.reversalEntryId === journalId ||
       Object.keys(payloadSnapshot).some(key => !["reversalEntryId", "date", "description"].includes(key)))) {
    fail("INVALID_ACCOUNTING_COMMAND_PAYLOAD", "Reverse command requires a distinct reversalEntryId and only supported reversal fields.");
  }

  const scope = deepFreeze({ tenantId, bookId, actorId });
  const safePayload = deepFreeze(payloadSnapshot);
  const digest = digestAccountingCommand({
    tenantId,
    bookId,
    type,
    journalId,
    payload: safePayload
  });

  return deepFreeze({
    ok: true,
    contract: "a1-accounting-journal-command-v1",
    scope,
    idempotencyKey,
    command: { type, journalId, payload: safePayload },
    commandDigest: digest,
    idempotencyScope: { tenantId, bookId, idempotencyKey },
    policy: {
      authorization: "trustedScope must be supplied by a verified server-side authorization boundary; this validator does not authenticate or authorize.",
      idempotency: "same tenant+book+idempotency key and same command digest is a replay; same key with a different digest is a conflict.",
      sequence: "event sequence, event ID, and occurredAt are assigned by the trusted persistence layer, never by the client command.",
      actor: "actorId is retained for audit attribution but excluded from the command digest; authorization must still run before returning an existing idempotency result."
    }
  });
}
