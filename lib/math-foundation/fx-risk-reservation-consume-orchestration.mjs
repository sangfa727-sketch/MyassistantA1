import { MathFoundationError } from "./decimal.mjs";
import { runFxRiskReservationUnitOfWork } from "./fx-risk-reservation-runtime.mjs";
import { evaluateFxReservationIdempotency, canonicalizeFxReservationRequest } from "./fx-risk-reservation-idempotency.mjs";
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
  "expectedVersion", "positionId", "positionPayload", "transactionRunner",
  "findIdempotencyRecord", "loadReservation", "findPaperPositionByReservation",
  "createPaperPosition", "updateReservation", "persistIdempotencyRecord"
]);
const CALLBACKS = [
  "transactionRunner", "findIdempotencyRecord", "loadReservation",
  "findPaperPositionByReservation", "createPaperPosition", "updateReservation",
  "persistIdempotencyRecord"
];
const identifier = (value, field) => {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 128 ||
      /[\u0000-\u001f\u007f]/.test(value)) {
    fail("INVALID_FX_RESERVATION_CONSUME_INPUT", field + " must be a non-blank string up to 128 characters without control characters.");
  }
  return value;
};
const canonical = value => canonicalizeFxReservationRequest(value).canonicalJson;
const freezeDeep = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
};

/**
 * Atomically converts one ACTIVE reservation into exactly one paper position.
 * All callbacks must use the supplied adapter transaction handle. The adapter
 * must enforce unique position-per-reservation, account serialization and rollback.
 */
export async function runFxRiskReservationConsumeCommand(input = {}) {
  if (!plain(input)) fail("INVALID_FX_RESERVATION_CONSUME_INPUT", "Input must be a plain object.");
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string") fail("INVALID_FX_RESERVATION_CONSUME_INPUT", "Symbol properties are not allowed.");
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_FX_RESERVATION_CONSUME_INPUT", "Only enumerable data properties are allowed.");
    }
    if (!FIELDS.has(key)) fail("UNEXPECTED_FX_RESERVATION_CONSUME_FIELD", "Unexpected field: " + key + ".");
  }
  for (const key of FIELDS) if (!Object.hasOwn(input, key) || input[key] === undefined) {
    fail("MISSING_FX_RESERVATION_CONSUME_FIELD", "Missing required field: " + key + ".");
  }
  for (const key of CALLBACKS) if (typeof input[key] !== "function") {
    fail("INVALID_FX_RESERVATION_CONSUME_CALLBACK", key + " must be a function.");
  }
  const tenantId = identifier(input.tenantId, "tenantId");
  const accountId = identifier(input.accountId, "accountId");
  const reservationId = identifier(input.reservationId, "reservationId");
  const positionId = identifier(input.positionId, "positionId");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
    fail("INVALID_FX_RESERVATION_CONSUME_VERSION", "expectedVersion must be a non-negative safe integer.");
  }
  if (!plain(input.positionPayload)) fail("INVALID_FX_RESERVATION_CONSUME_PAYLOAD", "positionPayload must be a plain object.");
  // Validate canonicalizability before opening the transaction; equality is checked against trusted reservation terms below.
  const positionPayload = freezeDeep(JSON.parse(canonical(input.positionPayload)));
  const expectedVersion = input.expectedVersion;
  const callbacks = Object.freeze(Object.fromEntries(CALLBACKS.map(key => [key, input[key]])));

  return runFxRiskReservationUnitOfWork({
    tenantId, accountId, operation: "consume",
    idempotencyKey: input.idempotencyKey, requestDigest: input.requestDigest,
    transactionRunner: callbacks.transactionRunner,
    execute: async (transaction, scope) => {
      const existingRecord = await callbacks.findIdempotencyRecord(transaction, scope);
      if (existingRecord !== null && !plain(existingRecord)) {
        fail("INVALID_FX_RESERVATION_CONSUME_IDEMPOTENCY_RECORD", "Idempotency lookup must return a plain record or null.");
      }
      const identity = evaluateFxReservationIdempotency({ ...scope, existingRecord });
      if (identity.decision === "replay") {
        return Object.freeze({ ok: true, decision: "replay", replay: true, result: identity.originalResult });
      }
      if (identity.decision === "conflict") {
        return Object.freeze({ ok: true, decision: "conflict", replay: false, recordId: identity.recordId });
      }

      const loaded = await callbacks.loadReservation(transaction, scope, reservationId);
      if (!safeRecord(loaded) || !Object.hasOwn(loaded, "reservation") ||
          !safeRecord(loaded.reservation) || !safeRecord(loaded.approvedPosition)) {
        fail("FX_RESERVATION_CONSUME_NOT_FOUND", "Reservation or its trusted approved position terms are unavailable.");
      }
      if (!Number.isSafeInteger(loaded.nowMs) || loaded.nowMs < 0) {
        fail("INVALID_FX_RESERVATION_CONSUME_TIME", "loadReservation must return trusted non-negative server/database nowMs.");
      }
      const reservation = loaded.reservation;
      if (reservation.reservationId !== reservationId) {
        fail("FX_RESERVATION_CONSUME_ID_MISMATCH", "Loaded reservation identity does not match the requested reservation.");
      }
      const positionPayloadJson = canonical(positionPayload);
      const approvedPositionJson = canonical(loaded.approvedPosition);
      if (positionPayloadJson !== approvedPositionJson) {
        fail("FX_RESERVATION_CONSUME_PAYLOAD_MISMATCH", "Paper-position payload must exactly match the reservation's trusted approved terms.");
      }

      const transition = evaluateFxRiskReservationTransition({
        reservation, expectedAccountId: accountId, expectedVersion,
        action: "consume", nowMs: loaded.nowMs, positionId
      });

      if (!transition.changed && transition.reservation.status === "CONSUMED") {
        const existingPosition = await callbacks.findPaperPositionByReservation(transaction, scope, reservationId);
        if (!safeRecord(existingPosition) || existingPosition.positionId !== positionId ||
            existingPosition.reservationId !== reservationId || existingPosition.accountId !== accountId ||
            canonical(existingPosition.positionPayload) !== approvedPositionJson) {
          fail("FX_RESERVATION_CONSUME_INVARIANT_VIOLATION", "Consumed reservation must have exactly one matching paper position.");
        }
        const result = Object.freeze({ ok: true, decision: "consumed", replay: false, idempotent: true,
          reservation: transition.reservation, position: existingPosition });
        await callbacks.persistIdempotencyRecord(transaction, scope, result);
        return result;
      }

      let position = null;
      if (transition.reservation.status === "CONSUMED") {
        position = await callbacks.createPaperPosition(transaction, scope, Object.freeze({
          positionId, reservationId, accountId, positionPayload
        }));
        if (!safeRecord(position) || position.positionId !== positionId ||
            position.reservationId !== reservationId || position.accountId !== accountId) {
          fail("INVALID_FX_RESERVATION_CONSUME_POSITION", "createPaperPosition must return the matching persisted position.");
        }
      }

      // If expiry won the race, persist EXPIRED only; never create a paper position.
      await callbacks.updateReservation(transaction, scope, transition.reservation, reservation.version);
      const result = Object.freeze({
        ok: true, decision: transition.reservation.status === "CONSUMED" ? "consumed" : "expired",
        replay: false, idempotent: false, reservation: transition.reservation, position
      });
      await callbacks.persistIdempotencyRecord(transaction, scope, result);
      return result;
    }
  });
}
