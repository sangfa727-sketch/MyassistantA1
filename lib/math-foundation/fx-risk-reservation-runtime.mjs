import { MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const INPUT_FIELDS = new Set([
  "transactionRunner", "tenantId", "accountId", "operation",
  "idempotencyKey", "requestDigest", "execute"
]);
const OPERATIONS = new Set(["reserve", "consume", "release", "expire"]);
const identifier = (value, field) => {
  if (typeof value !== "string" || value.length < 1 || value.length > 128 ||
      value.trim().length === 0 || /[\u0000-\u001f\u007f]/.test(value)) {
    fail("INVALID_FX_RESERVATION_RUNTIME_SCOPE", field + " must be a non-blank string up to 128 characters without control characters.");
  }
  return value;
};

/**
 * Runs one trusted reservation command inside an adapter-owned account transaction.
 *
 * The adapter must provide atomic commit/rollback, tenant+account isolation,
 * account-scoped serialization (row lock or serializable CAS), and retry behavior.
 * This coordinator does not implement or prove those database guarantees.
 *
 * execute(tx) must perform all reads and writes through the supplied transaction
 * handle, use the supplied idempotency identity, and avoid external side effects.
 * The adapter may re-invoke execute(tx) after a serialization retry, so execute
 * must be retry-safe and must not generate a new logical command identity.
 */
export async function runFxRiskReservationUnitOfWork(input = {}) {
  if (!plain(input)) fail("INVALID_FX_RESERVATION_RUNTIME_INPUT", "Input must be a plain object.");
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string") fail("INVALID_FX_RESERVATION_RUNTIME_INPUT", "Symbol properties are not allowed.");
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_FX_RESERVATION_RUNTIME_INPUT", "Only enumerable data properties are allowed.");
    }
    if (!INPUT_FIELDS.has(key)) fail("INVALID_FX_RESERVATION_RUNTIME_INPUT", "Unexpected field: " + key + ".");
  }
  for (const key of INPUT_FIELDS) if (!Object.hasOwn(input, key) || input[key] === undefined) {
    fail("MISSING_FX_RESERVATION_RUNTIME_FIELD", "Missing required field: " + key + ".");
  }
  if (typeof input.transactionRunner !== "function") {
    fail("INVALID_FX_RESERVATION_TRANSACTION_RUNNER", "transactionRunner must be a function supplied by the persistence adapter.");
  }
  if (typeof input.execute !== "function") {
    fail("INVALID_FX_RESERVATION_RUNTIME_EXECUTOR", "execute must be a function.");
  }
  const tenantId = identifier(input.tenantId, "tenantId");
  const accountId = identifier(input.accountId, "accountId");
  if (!OPERATIONS.has(input.operation)) fail("INVALID_FX_RESERVATION_RUNTIME_OPERATION", "Unsupported reservation operation.");
  if (typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(input.idempotencyKey)) {
    fail("INVALID_FX_RESERVATION_RUNTIME_IDEMPOTENCY_KEY", "idempotencyKey must be 8-128 supported characters.");
  }
  if (typeof input.requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(input.requestDigest)) {
    fail("INVALID_FX_RESERVATION_RUNTIME_REQUEST_DIGEST", "requestDigest must be a lowercase SHA-256 hex digest.");
  }

  const scope = Object.freeze({
    tenantId, accountId, operation: input.operation,
    idempotencyKey: input.idempotencyKey, requestDigest: input.requestDigest
  });
  return input.transactionRunner(scope, async transaction => {
    if (transaction === null || transaction === undefined) {
      fail("INVALID_FX_RESERVATION_TRANSACTION_HANDLE", "Adapter must provide an active transaction handle.");
    }
    return input.execute(transaction, scope);
  });
}
