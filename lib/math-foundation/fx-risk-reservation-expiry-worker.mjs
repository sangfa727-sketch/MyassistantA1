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
  "tenantId", "accountId", "idempotencyKey", "requestDigest", "batchSize",
  "transactionRunner", "findIdempotencyRecord", "loadExpiredReservations",
  "updateReservation", "persistIdempotencyRecord"
]);
const CALLBACKS = [
  "transactionRunner", "findIdempotencyRecord", "loadExpiredReservations",
  "updateReservation", "persistIdempotencyRecord"
];
const identifier = (value, field) => {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 128 ||
      /[\u0000-\u001f\u007f]/.test(value)) {
    fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_INPUT", field + " must be a non-blank string up to 128 characters without control characters.");
  }
  return value;
};

/**
 * Processes one bounded account-scoped expiry batch in the adapter-owned transaction.
 * The adapter must serialize this operation against admission, consume and release,
 * query only ACTIVE rows with expiresAtMs <= trusted database time, and CAS each version.
 */
export async function runFxRiskReservationExpiryWorker(input = {}) {
  if (!plain(input)) fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_INPUT", "Input must be a plain object.");
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string") fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_INPUT", "Symbol properties are not allowed.");
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_INPUT", "Only enumerable data properties are allowed.");
    }
    if (!FIELDS.has(key)) fail("UNEXPECTED_FX_RESERVATION_EXPIRY_WORKER_FIELD", "Unexpected field: " + key + ".");
  }
  for (const key of FIELDS) if (!Object.hasOwn(input, key) || input[key] === undefined) {
    fail("MISSING_FX_RESERVATION_EXPIRY_WORKER_FIELD", "Missing required field: " + key + ".");
  }
  for (const key of CALLBACKS) if (typeof input[key] !== "function") {
    fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_CALLBACK", key + " must be a function.");
  }
  const tenantId = identifier(input.tenantId, "tenantId");
  const accountId = identifier(input.accountId, "accountId");
  if (!Number.isSafeInteger(input.batchSize) || input.batchSize < 1 || input.batchSize > 500) {
    fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_BATCH_SIZE", "batchSize must be an integer from 1 through 500.");
  }
  const batchSize = input.batchSize;
  const callbacks = Object.freeze(Object.fromEntries(CALLBACKS.map(key => [key, input[key]])));

  return runFxRiskReservationUnitOfWork({
    tenantId, accountId, operation: "expire",
    idempotencyKey: input.idempotencyKey, requestDigest: input.requestDigest,
    transactionRunner: callbacks.transactionRunner,
    execute: async (transaction, scope) => {
      const existingRecord = await callbacks.findIdempotencyRecord(transaction, scope);
      if (existingRecord !== null && !safeRecord(existingRecord)) {
        fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_IDEMPOTENCY_RECORD", "Idempotency lookup must return a plain record or null.");
      }
      const identity = evaluateFxReservationIdempotency({ ...scope, existingRecord });
      if (identity.decision === "replay") {
        return Object.freeze({ ok: true, decision: "replay", replay: true, result: identity.originalResult });
      }
      if (identity.decision === "conflict") {
        return Object.freeze({ ok: true, decision: "conflict", replay: false, recordId: identity.recordId });
      }

      const loaded = await callbacks.loadExpiredReservations(transaction, scope, batchSize);
      if (!safeRecord(loaded) || !Number.isSafeInteger(loaded.nowMs) || loaded.nowMs < 0 ||
          !Array.isArray(loaded.reservations) || loaded.reservations.length > batchSize) {
        fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_SNAPSHOT", "Loader must return trusted non-negative nowMs and a bounded reservations array.");
      }
      const seen = new Set();
      const expired = [];
      for (const reservation of loaded.reservations) {
        if (!safeRecord(reservation)) fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_RESERVATION", "Every loaded reservation must be a plain data record.");
        if (typeof reservation.reservationId !== "string" || reservation.reservationId.trim().length === 0 || reservation.reservationId.length > 128 || seen.has(reservation.reservationId)) {
          fail("INVALID_FX_RESERVATION_EXPIRY_WORKER_RESERVATION", "Reservation IDs must be unique non-empty strings in a batch.");
        }
        seen.add(reservation.reservationId);
        const transition = evaluateFxRiskReservationTransition({
          reservation, expectedAccountId: accountId, expectedVersion: reservation.version,
          action: "expire", nowMs: loaded.nowMs
        });
        if (transition.changed !== true || transition.reservation.status !== "EXPIRED") {
          fail("FX_RESERVATION_EXPIRY_WORKER_INVALID_TRANSITION", "Only ACTIVE reservations expired at the trusted database time may be changed.");
        }
        const updated = await callbacks.updateReservation(
          transaction, scope, transition.reservation, reservation.version
        );
        if (updated !== true) {
          fail("FX_RESERVATION_EXPIRY_WORKER_STALE_SNAPSHOT", "Conditional reservation update did not affect exactly one row; abort the batch and retry from a fresh snapshot.");
        }
        expired.push(transition.reservation);
      }
      const result = Object.freeze({
        ok: true, decision: "processed", replay: false,
        scannedCount: loaded.reservations.length,
        expiredCount: expired.length,
        expiredReservationIds: Object.freeze(expired.map(item => item.reservationId))
      });
      await callbacks.persistIdempotencyRecord(transaction, scope, result);
      return result;
    }
  });
}
