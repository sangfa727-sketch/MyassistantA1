import { MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const RESERVATION_FIELDS = new Set([
  "reservationId", "accountId", "status", "version", "createdAtMs", "expiresAtMs", "positionId"
]);
const INPUT_FIELDS = new Set(["reservation", "expectedAccountId", "expectedVersion", "action", "nowMs", "positionId"]);

function validateDataRecord(value, allowedFields, code, unknownFieldCode, label) {
  if (!plain(value)) fail(code, label + " must be a plain object.");
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail(code, label + " cannot contain symbol properties.");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail(code, label + " must contain only enumerable data properties.");
    }
    if (!allowedFields.has(key)) fail(unknownFieldCode, "Unexpected " + label.toLowerCase() + " field: " + key + ".");
  }
}

/**
 * Pure lifecycle transition evaluator. It does not persist, lock, or serialize
 * concurrent requests; callers must enforce those guarantees in their store.
 */
export function evaluateFxRiskReservationTransition(input = {}) {
  validateDataRecord(input, INPUT_FIELDS, "INVALID_FX_RESERVATION_TRANSITION_INPUT", "UNEXPECTED_FX_RESERVATION_TRANSITION_FIELD", "Input");
  for (const key of ["reservation", "expectedAccountId", "expectedVersion", "action", "nowMs"]) {
    if (!Object.hasOwn(input, key) || input[key] === undefined) {
      fail("MISSING_FX_RESERVATION_TRANSITION_FIELD", "Missing required field: " + key + ".");
    }
  }
  const reservation = input.reservation;
  validateDataRecord(reservation, RESERVATION_FIELDS, "INVALID_FX_RESERVATION_RECORD", "UNEXPECTED_FX_RESERVATION_FIELD", "Reservation");
  for (const key of ["reservationId", "accountId"]) {
    if (typeof reservation[key] !== "string" || reservation[key].length < 1 || reservation[key].length > 128) {
      fail("INVALID_FX_RESERVATION_RECORD", key + " must be a non-empty string up to 128 characters.");
    }
  }
  if (typeof input.expectedAccountId !== "string" || input.expectedAccountId.length < 1 ||
      input.expectedAccountId.length > 128 || reservation.accountId !== input.expectedAccountId) {
    fail("FX_RESERVATION_ACCOUNT_SCOPE_MISMATCH", "Reservation account does not match the trusted account scope.");
  }
  if (!["ACTIVE", "CONSUMED", "RELEASED", "EXPIRED"].includes(reservation.status)) {
    fail("INVALID_FX_RESERVATION_STATUS", "Reservation status is invalid.");
  }
  for (const key of ["version", "createdAtMs", "expiresAtMs", "expectedVersion", "nowMs"]) {
    const value = key === "expectedVersion" || key === "nowMs" ? input[key] : reservation[key];
    if (!Number.isSafeInteger(value) || value < 0) {
      fail("INVALID_FX_RESERVATION_VERSION_OR_TIME", key + " must be a non-negative safe integer.");
    }
  }
  if (reservation.expiresAtMs <= reservation.createdAtMs) {
    fail("INVALID_FX_RESERVATION_EXPIRY", "expiresAtMs must be later than createdAtMs.");
  }
  if (reservation.status === "CONSUMED" &&
      (typeof reservation.positionId !== "string" || reservation.positionId.length < 1 || reservation.positionId.length > 128)) {
    fail("INVALID_FX_RESERVATION_RECORD", "Consumed reservations require a valid positionId.");
  }
  if (reservation.status !== "CONSUMED" && Object.hasOwn(reservation, "positionId")) {
    fail("INVALID_FX_RESERVATION_RECORD", "Only consumed reservations may contain positionId.");
  }
  if (!["consume", "release", "expire"].includes(input.action)) {
    fail("INVALID_FX_RESERVATION_ACTION", "Action must be consume, release, or expire.");
  }
  if (input.action === "consume" &&
      (typeof input.positionId !== "string" || input.positionId.length < 1 || input.positionId.length > 128)) {
    fail("INVALID_FX_RESERVATION_POSITION", "consume requires a valid positionId.");
  }
  if (input.action !== "consume" && Object.hasOwn(input, "positionId")) {
    fail("UNEXPECTED_FX_RESERVATION_TRANSITION_FIELD", "positionId is only valid for consume.");
  }

  const requestedStatus = input.action === "consume" ? "CONSUMED" :
    input.action === "release" ? "RELEASED" : "EXPIRED";
  if (reservation.status !== "ACTIVE") {
    const sameOutcome = reservation.status === requestedStatus &&
      (requestedStatus !== "CONSUMED" || reservation.positionId === input.positionId);
    if (sameOutcome) return freeze({
      ok: true, version: "1.44.0", changed: false, idempotent: true,
      reservation: freeze({ ...reservation }),
      methodology: "Repeated identical terminal outcome is an idempotent no-op; persistence-level idempotency remains the caller's responsibility."
    });
    fail("FX_RESERVATION_TERMINAL_CONFLICT", "A terminal reservation cannot be reopened or changed to another terminal outcome.");
  }
  if (input.expectedVersion !== reservation.version) {
    fail("FX_RESERVATION_VERSION_CONFLICT", "Reservation version does not match expectedVersion.");
  }

  const expired = input.nowMs >= reservation.expiresAtMs;
  if (input.action === "expire" && !expired) {
    fail("FX_RESERVATION_NOT_EXPIRED", "An active reservation cannot be expired before expiresAtMs.");
  }
  const nextStatus = expired ? "EXPIRED" : requestedStatus;
  const nextReservation = {
    reservationId: reservation.reservationId,
    accountId: reservation.accountId,
    status: nextStatus,
    version: reservation.version + 1,
    createdAtMs: reservation.createdAtMs,
    expiresAtMs: reservation.expiresAtMs
  };
  if (!Number.isSafeInteger(nextReservation.version)) {
    fail("FX_RESERVATION_VERSION_OVERFLOW", "Reservation version cannot exceed the safe integer range.");
  }
  if (nextStatus === "CONSUMED") nextReservation.positionId = input.positionId;
  return freeze({
    ok: true, version: "1.44.0", changed: true, idempotent: false,
    reservation: freeze(nextReservation),
    methodology: expired
      ? "Expiry takes precedence at or after expiresAtMs; the reservation becomes terminal EXPIRED."
      : "ACTIVE transitions once to the requested terminal state; persistence and concurrency control are external."
  });
}
