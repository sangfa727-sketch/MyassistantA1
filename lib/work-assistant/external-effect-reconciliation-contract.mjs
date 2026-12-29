const INPUT_KEYS = [
  "version", "executionId", "actorId", "tenantId", "operationId",
  "payloadDigest", "idempotencyKey", "status", "sourceId", "evidenceId",
  "providerOperationId", "observedAt", "checkedAt", "maxAgeMs"
];
const STATUSES = new Set(["not_started", "not_accepted", "accepted", "completed", "unknown"]);
const DIGEST = /^[a-f0-9]{64}$/u;
const MAX_AGE_MS = 5 * 60 * 1000;

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(label + " must be a plain object");
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}

function text(value, label, max = 200) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const normalized = value.normalize("NFC").trim();
  if (!normalized || normalized.length > max ||
      [...normalized].some((character) => {
        const code = character.codePointAt(0);
        return code < 32 || code === 127;
      })) {
    throw new TypeError(label + " is invalid");
  }
  return normalized;
}

function utc(value, label) {
  const normalized = text(value, label, 20);
  if (!/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/u.test(normalized) ||
      !Number.isFinite(Date.parse(normalized)) ||
      new Date(Date.parse(normalized)).toISOString().slice(0, 19) + "Z" !== normalized) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return normalized;
}

/**
 * Validate and bind a dispatcher/reconciliation observation to one exact execution operation.
 *
 * This validates the evidence envelope only. It does not authenticate the source, verify
 * signatures, prove provider truth, or make a status trustworthy by itself. Production callers
 * must obtain this object from an authenticated, allow-listed reconciliation adapter.
 */
export function validateExternalEffectObservation(input, expected) {
  plain(input, INPUT_KEYS, "external effect observation");
  plain(expected, ["executionId", "actorId", "tenantId", "operationId", "payloadDigest", "idempotencyKey"], "expected operation");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!STATUSES.has(input.status)) throw new TypeError("status is invalid");

  const observed = {
    executionId: text(input.executionId, "executionId"),
    actorId: text(input.actorId, "actorId"),
    tenantId: text(input.tenantId, "tenantId"),
    operationId: text(input.operationId, "operationId"),
    payloadDigest: typeof input.payloadDigest === "string" && DIGEST.test(input.payloadDigest)
      ? input.payloadDigest.toLowerCase()
      : (() => { throw new TypeError("payloadDigest must be a SHA-256 hex digest"); })(),
    idempotencyKey: text(input.idempotencyKey, "idempotencyKey"),
    status: input.status,
    sourceId: text(input.sourceId, "sourceId", 120),
    evidenceId: text(input.evidenceId, "evidenceId", 240),
    providerOperationId: input.providerOperationId === undefined || input.providerOperationId === null
      ? null
      : text(input.providerOperationId, "providerOperationId", 240),
    observedAt: utc(input.observedAt, "observedAt"),
    checkedAt: utc(input.checkedAt, "checkedAt")
  };

  for (const key of ["executionId", "actorId", "tenantId", "operationId", "idempotencyKey"]) {
    if (observed[key] !== text(expected[key], "expected." + key)) {
      throw new TypeError(key + " does not match the expected operation");
    }
  }
  if (observed.payloadDigest !== (typeof expected.payloadDigest === "string" ? expected.payloadDigest.toLowerCase() : "")) {
    throw new TypeError("payloadDigest does not match the expected operation");
  }

  const maxAgeMs = input.maxAgeMs === undefined ? MAX_AGE_MS : input.maxAgeMs;
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1 || maxAgeMs > MAX_AGE_MS) {
    throw new TypeError("maxAgeMs must be an integer between 1 and 300000");
  }
  const observedMs = Date.parse(observed.observedAt);
  const checkedMs = Date.parse(observed.checkedAt);
  if (checkedMs < observedMs) throw new TypeError("checkedAt must not predate observedAt");
  if (checkedMs - observedMs > maxAgeMs) throw new TypeError("external effect observation is stale");
  if (checkedMs > Date.now() + 60_000) throw new TypeError("checkedAt must not be in the future");

  return Object.freeze({ version: 1, ...observed, maxAgeMs });
}
