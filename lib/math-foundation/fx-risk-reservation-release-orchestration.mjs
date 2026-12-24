import { MathFoundationError } from "./decimal.mjs";
import { runFxRiskReservationUnitOfWork } from "./fx-risk-reservation-runtime.mjs";
import { evaluateFxReservationIdempotency } from "./fx-risk-reservation-idempotency.mjs";
import { evaluateFxRiskReservationTransition } from "./fx-risk-reservation-transition.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const safeRecord = value => {
  if (!plain(value)) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return false;
  }
  return true;
};
const FIELDS = new Set([
  "tenantId", "accountId", "idempotencyKey", "requestDigest", "reservationId",
  "expectedVersion", "transactionRunner", "findIdempotencyRecord",
  "loadReservation", "updateReservation", "persistIdempotencyRecord"
]);
const CALLBACKS = [
  "transactionRunner", "findIdempotencyRecord", "loadReservation",
  "updateReservation", "persistIdempotencyRecord"
];
const identifier = (value, field) => {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 128 ||
      /[\u0000-\u001f\u007f]/.test(value)) {
    fail("INVALID_FX_RESERVATION_RELEASE_INPUT", field + " must be a non-blank string up to 128 characters without control characters.");
  }
  return value;
};

/**
 * Releases one ACTIVE reservation inside an adapter-owned transaction.
 * The adapter owns atomicity, account serialization, scoped uniqueness and retries.
 */
export async function runFxRiskReservationReleaseCommand(input = {}) {
  if (!plain(input)) fail("INVALID_FX_RESERVATION_RELEASE_INPUT", "Input must be a plain object.");
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string") fail("INVALID_FX_RESERVATION_RELEASE_INPUT", "Symbol properties are not allowed.");
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_FX_RESERVATION_RELEASE_INPUT", "Only enumerable data properties are allowed.");
    }
    if (!FIELDS.has(key)) fail("UNEXPECTED_FX_RESERVATION_RELEASE_FIELD", "Unexpected field: " + key + ".");
  }
  for (const key of FIELDS) if (!Object.hasOwn(input, key) || input[key] === undefined) {
    fail("MISSING_FX_RESERVATION_RELEASE_FIELD", "Missing required field: " + key + ".");
  }
  for (const key of CALLBACKS) if (typeof input[key] !== "function") {
    fail("INVALID_FX_RESERVATION_RELEASE_CALLBACK", key + " must be a function.");
  }

  const tenantId = identifier(input.tenantId, "tenantId");
  const accountId = identifier(input.accountId, "accountId");
  const reservationId = identifier(input.reservationId, "reservationId");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
    fail("INVALID_FX_RESERVATION_RELEASE_VERSION", "expectedVersion must be a non-negative safe integer.");
  }
  const expectedVersion = input.expectedVersion;
  const callbacks = Object.freeze(Object.fromEntries(CALLBACKS.map(key => [key, input[key]])));

  return runFxRiskReservationUnitOfWork({
    tenantId, accountId, operation: "release",
    idempotencyKey: input.idempotencyKey, requestDigest: input.requestDigest,
    transactionRunner: callbacks.transactionRunner,
    execute: async (transaction, scope) => {
      const existingRecord = await callbacks.findIdempotencyRecord(transaction, scope);
      if (existingRecord !== null && !safeRecord(existingRecord)) {
        fail("INVALID_FX_RESERVATION_RELEASE_IDEMPOTENCY_RECORD", "Idempotency lookup must return a plain record or null.");
      }
      const identity = evaluateFxReservationIdempotency({ ...scope, existingRecord });
      if (identity.decision === "replay") {
        return Object.freeze({ ok: true, decision: "replay", replay: true, result: identity.originalResult });
      }
      if (identity.decision === "conflict") {
        return Object.freeze({ ok: true, decision: "conflict", replay: false, recordId: identity.recordId });
      }

      const loaded = await callbacks.loadReservation(transaction, scope, reservationId);
      if (!safeRecord(loaded) || !Object.hasOwn(loaded, "reservation") || !safeRecord(loaded.reservation)) {
        fail("FX_RESERVATION_RELEASE_NOT_FOUND", "Reservation is unavailable in the trusted account scope.");
      }
      if (!Number.isSafeInteger(loaded.nowMs) || loaded.nowMs < 0) {
        fail("INVALID_FX_RESERVATION_RELEASE_TIME", "loadReservation must return trusted non-negative server/database nowMs.");
      }
      const reservation = loaded.reservation;
      if (reservation.reservationId !== reservationId) {
        fail("FX_RESERVATION_RELEASE_ID_MISMATCH", "Loaded reservation identity does not match the requested reservation.");
      }
      const transition = evaluateFxRiskReservationTransition({
        reservation, expectedAccountId: accountId, expectedVersion,
        action: "release", nowMs: loaded.nowMs
      });

      if (transition.changed) {
        await callbacks.updateReservation(transaction, scope, transition.reservation, reservation.version);
      }
      const result = Object.freeze({
        ok: true,
        decision: transition.reservation.status === "RELEASED" ? "released" : "expired",
        replay: false, idempotent: transition.idempotent,
        reservation: transition.reservation
      });
      await callbacks.persistIdempotencyRecord(transaction, scope, result);
      return result;
    }
  });
}
