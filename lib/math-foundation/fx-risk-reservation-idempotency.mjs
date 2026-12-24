import { MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const assertDataProperties = (value, code) => {
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail(code, "Symbol properties are not JSON-compatible.");
    if (Array.isArray(value) && key === "length") continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) fail(code, "Only enumerable data properties are JSON-compatible.");
  }
};
const freezeDeep = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
};
const MAX_DEPTH = 32;
const MAX_NODES = 10000;
const MAX_ARRAY_LENGTH = 1000;
const MAX_OBJECT_KEYS = 256;
const MAX_STRING_LENGTH = 8192;
const MAX_CANONICAL_LENGTH = 65536;

/**
 * Canonical JSON for trusted server-side hashing. Decimal amounts must be strings;
 * numbers are restricted to safe integers to avoid binary floating-point ambiguity.
 */
export function canonicalizeFxReservationRequest(value) {
  let nodes = 0;
  const ancestors = new Set();
  const visit = (item, depth) => {
    nodes += 1;
    if (nodes > MAX_NODES) fail("FX_RESERVATION_CANONICAL_LIMIT", "Request exceeds the maximum node count.");
    if (depth > MAX_DEPTH) fail("FX_RESERVATION_CANONICAL_LIMIT", "Request exceeds the maximum nesting depth.");
    if (item === null || typeof item === "boolean") return item;
    if (typeof item === "string") {
      if (item.length > MAX_STRING_LENGTH) fail("FX_RESERVATION_CANONICAL_LIMIT", "String value exceeds the maximum length.");
      return item.normalize("NFC");
    }
    if (typeof item === "number") {
      if (!Number.isSafeInteger(item)) fail("FX_RESERVATION_NON_CANONICAL_NUMBER", "Only safe integer numbers are canonical; use decimal strings for monetary values.");
      return item;
    }
    if (typeof item !== "object") fail("FX_RESERVATION_NON_JSON_VALUE", "Request contains a value that is not JSON-compatible.");
    if (ancestors.has(item)) fail("FX_RESERVATION_CIRCULAR_REQUEST", "Circular references are not allowed.");
    ancestors.add(item);
    let result;
    if (Array.isArray(item)) {
      if (item.length > MAX_ARRAY_LENGTH) fail("FX_RESERVATION_CANONICAL_LIMIT", "Array exceeds the maximum length.");
      result = [];
      assertDataProperties(item, "FX_RESERVATION_NON_JSON_VALUE");
      for (let index = 0; index < item.length; index += 1) {
        if (!Object.hasOwn(item, index)) fail("FX_RESERVATION_SPARSE_ARRAY", "Sparse arrays are not canonical.");
        result.push(visit(item[index], depth + 1));
      }
      for (const key of Object.keys(item)) {
        if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= item.length) {
          fail("FX_RESERVATION_NON_JSON_VALUE", "Arrays cannot contain custom enumerable properties.");
        }
      }
    } else {
      if (!plain(item)) fail("FX_RESERVATION_NON_JSON_VALUE", "Only plain objects are canonical.");
      assertDataProperties(item, "FX_RESERVATION_NON_JSON_VALUE");
      const keys = Object.keys(item);
      if (keys.length > MAX_OBJECT_KEYS) fail("FX_RESERVATION_CANONICAL_LIMIT", "Object exceeds the maximum key count.");
      result = Object.create(null);
      const normalizedKeys = new Set();
      for (const key of keys) {
        const normalizedKey = key.normalize("NFC");
        if (normalizedKeys.has(normalizedKey)) fail("FX_RESERVATION_NORMALIZED_KEY_COLLISION", "Object keys collide after Unicode NFC normalization.");
        normalizedKeys.add(normalizedKey);
        if (item[key] === undefined) fail("FX_RESERVATION_NON_JSON_VALUE", "Undefined object values are not canonical.");
        result[normalizedKey] = visit(item[key], depth + 1);
      }
    }
    ancestors.delete(item);
    if (!Array.isArray(result)) {
      const ordered = Object.create(null);
      for (const key of Object.keys(result).sort()) ordered[key] = result[key];
      return ordered;
    }
    return result;
  };
  const normalized = visit(value, 0);
  const canonicalJson = JSON.stringify(normalized);
  if (canonicalJson.length > MAX_CANONICAL_LENGTH) {
    fail("FX_RESERVATION_CANONICAL_LIMIT", "Canonical request exceeds the maximum serialized length.");
  }
  return freezeDeep({ ok: true, version: "1.43.0", canonicalJson, methodology:
    "Object keys are sorted after NFC normalization; strings use NFC; arrays preserve order; only JSON values and safe integer numbers are accepted. Hash canonicalJson with SHA-256 in the trusted server runtime." });
}

const IDENTITY_FIELDS = new Set(["tenantId", "accountId", "operation", "idempotencyKey", "requestDigest"]);
const RECORD_FIELDS = new Set([...IDENTITY_FIELDS, "recordId", "result"]);
const OPERATIONS = new Set(["reserve", "consume", "release", "expire"]);

/**
 * Resolves a scoped idempotency identity against an existing trusted record.
 * The unique constraint and insert/read race must be enforced by the persistence adapter.
 */
export function evaluateFxReservationIdempotency(input = {}) {
  if (!plain(input)) fail("INVALID_FX_RESERVATION_IDEMPOTENCY_INPUT", "Input must be a plain object.");
  assertDataProperties(input, "INVALID_FX_RESERVATION_IDEMPOTENCY_INPUT");
  for (const key of ["tenantId", "accountId", "operation", "idempotencyKey", "requestDigest", "existingRecord"]) {
    if (!Object.hasOwn(input, key) || input[key] === undefined) fail("MISSING_FX_RESERVATION_IDEMPOTENCY_FIELD", "Missing required field: " + key + ".");
  }
  for (const key of Object.keys(input)) {
    if (!new Set([...IDENTITY_FIELDS, "existingRecord"]).has(key)) fail("UNEXPECTED_FX_RESERVATION_IDEMPOTENCY_FIELD", "Unexpected field: " + key + ".");
  }
  for (const key of ["tenantId", "accountId"]) {
    if (typeof input[key] !== "string" || input[key].length < 1 || input[key].length > 128) {
      fail("INVALID_FX_RESERVATION_IDENTITY", key + " must be a non-empty string up to 128 characters.");
    }
  }
  if (!OPERATIONS.has(input.operation)) fail("INVALID_FX_RESERVATION_OPERATION", "Unsupported reservation operation.");
  if (typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(input.idempotencyKey)) {
    fail("INVALID_FX_RESERVATION_IDEMPOTENCY_KEY", "Idempotency key must be 8-128 characters using letters, digits, dot, underscore, colon or hyphen.");
  }
  if (typeof input.requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(input.requestDigest)) {
    fail("INVALID_FX_RESERVATION_REQUEST_DIGEST", "requestDigest must be a lowercase SHA-256 hex digest.");
  }
  const existing = input.existingRecord;
  if (existing === null) return Object.freeze({
    ok: true, version: "1.43.0", decision: "new", replay: false,
    methodology: "No existing scoped identity was supplied; the adapter must atomically insert under a tenant/account/operation/idempotency-key unique constraint."
  });
  if (!plain(existing)) fail("INVALID_FX_RESERVATION_IDEMPOTENCY_RECORD", "Existing record must be a plain object or null.");
  assertDataProperties(existing, "INVALID_FX_RESERVATION_IDEMPOTENCY_RECORD");
  for (const key of Object.keys(existing)) if (!RECORD_FIELDS.has(key)) {
    fail("UNEXPECTED_FX_RESERVATION_IDEMPOTENCY_RECORD_FIELD", "Unexpected existing record field: " + key + ".");
  }
  for (const key of IDENTITY_FIELDS) {
    if (typeof existing[key] !== "string" || existing[key].length < 1) {
      fail("INVALID_FX_RESERVATION_IDEMPOTENCY_RECORD", "Existing record identity is incomplete.");
    }
  }
  if (typeof existing.recordId !== "string" || existing.recordId.length < 1 || existing.recordId.length > 128 ||
      !Object.hasOwn(existing, "result")) {
    fail("INVALID_FX_RESERVATION_IDEMPOTENCY_RECORD", "Existing record requires recordId and original result.");
  }
  if (existing.tenantId !== input.tenantId || existing.accountId !== input.accountId ||
      existing.operation !== input.operation || existing.idempotencyKey !== input.idempotencyKey) {
    fail("FX_RESERVATION_IDEMPOTENCY_SCOPE_MISMATCH", "Existing idempotency record does not match the trusted identity scope.");
  }
  if (existing.requestDigest !== input.requestDigest) {
    return Object.freeze({
      ok: true, version: "1.43.0", decision: "conflict", replay: false,
      recordId: existing.recordId,
      methodology: "The scoped idempotency key already exists with a different canonical request digest; do not mutate the original record."
    });
  }
  const canonicalResult = canonicalizeFxReservationRequest(existing.result);
  const originalResult = freezeDeep(JSON.parse(canonicalResult.canonicalJson));
  return Object.freeze({
    ok: true, version: "1.43.0", decision: "replay", replay: true,
    recordId: existing.recordId, originalResult,
    methodology: "The scoped key and SHA-256 request digest match; return the original persisted result without executing the operation again."
  });
}
