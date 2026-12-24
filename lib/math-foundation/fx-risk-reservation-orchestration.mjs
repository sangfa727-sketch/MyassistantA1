import { MathFoundationError } from "./decimal.mjs";
import { runFxRiskReservationUnitOfWork } from "./fx-risk-reservation-runtime.mjs";
import { evaluateFxReservationIdempotency } from "./fx-risk-reservation-idempotency.mjs";
import { evaluateFxRiskReservationAdmission } from "./fx-risk-reservation-admission.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const FIELDS = new Set([
  "tenantId", "accountId", "idempotencyKey", "requestDigest", "transactionRunner",
  "findIdempotencyRecord", "expireActiveReservations", "loadAdmissionInput",
  "createReservation", "persistIdempotencyRecord"
]);
const CALLBACKS = [
  "transactionRunner", "findIdempotencyRecord", "expireActiveReservations",
  "loadAdmissionInput", "createReservation", "persistIdempotencyRecord"
];

function validateInput(input) {
  if (!plain(input)) fail("INVALID_FX_RESERVATION_ORCHESTRATION_INPUT", "Input must be a plain object.");
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string") fail("INVALID_FX_RESERVATION_ORCHESTRATION_INPUT", "Symbol properties are not allowed.");
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_FX_RESERVATION_ORCHESTRATION_INPUT", "Only enumerable data properties are allowed.");
    }
    if (!FIELDS.has(key)) fail("UNEXPECTED_FX_RESERVATION_ORCHESTRATION_FIELD", "Unexpected field: " + key + ".");
  }
  for (const key of FIELDS) if (!Object.hasOwn(input, key) || input[key] === undefined) {
    fail("MISSING_FX_RESERVATION_ORCHESTRATION_FIELD", "Missing required field: " + key + ".");
  }
  for (const key of CALLBACKS) if (typeof input[key] !== "function") {
    fail("INVALID_FX_RESERVATION_ORCHESTRATION_CALLBACK", key + " must be a function.");
  }
  if (typeof input.tenantId !== "string" || input.tenantId.trim().length === 0 ||
      input.tenantId.length > 128 || /[\\u0000-\\u001f\\u007f]/.test(input.tenantId) ||
      typeof input.accountId !== "string" || input.accountId.trim().length === 0 ||
      input.accountId.length > 128 || /[\\u0000-\\u001f\\u007f]/.test(input.accountId)) {
    fail("INVALID_FX_RESERVATION_ORCHESTRATION_SCOPE", "Tenant and account identifiers must be non-blank strings up to 128 characters without control characters.");
  }
}

function assertRecordOrNull(record) {
  if (record === null) return;
  if (!plain(record)) fail("INVALID_FX_RESERVATION_ORCHESTRATION_IDEMPOTENCY_RECORD", "Idempotency lookup must return a plain record or null.");
}

/**
 * Coordinates the reserve command inside the adapter-owned transaction.
 * All callbacks must use only the supplied transaction handle and trusted server state.
 * The adapter owns atomicity, scoped uniqueness, serialization, commit/rollback and retries.
 */
export async function runFxRiskReservationAdmissionCommand(input = {}) {
  validateInput(input);
  const command = Object.freeze({
    tenantId: input.tenantId,
    accountId: input.accountId,
    operation: "reserve",
    idempotencyKey: input.idempotencyKey,
    requestDigest: input.requestDigest
  });
  return runFxRiskReservationUnitOfWork({
    ...command,
    transactionRunner: input.transactionRunner,
    execute: async (transaction, scope) => {
      const existingRecord = await input.findIdempotencyRecord(transaction, scope);
      assertRecordOrNull(existingRecord);
      const identity = evaluateFxReservationIdempotency({ ...scope, existingRecord });
      if (identity.decision === "replay") {
        return Object.freeze({ ok: true, decision: "replay", replay: true, result: identity.originalResult });
      }
      if (identity.decision === "conflict") {
        return Object.freeze({ ok: true, decision: "conflict", replay: false, recordId: identity.recordId });
      }

      await input.expireActiveReservations(transaction, scope);
      const admissionInput = await input.loadAdmissionInput(transaction, scope);
      const admission = evaluateFxRiskReservationAdmission(admissionInput);
      let result;
      if (admission.admission.allowNewTrade !== true) {
        result = Object.freeze({ ok: true, decision: "deny", replay: false, admission });
      } else {
        const reservation = await input.createReservation(transaction, scope, admission);
        if (!plain(reservation)) fail("INVALID_FX_RESERVATION_ORCHESTRATION_RESULT", "createReservation must return a plain reservation record.");
        result = Object.freeze({ ok: true, decision: "reserved", replay: false, reservation, admission });
      }
      await input.persistIdempotencyRecord(transaction, scope, result);
      return result;
    }
  });
}
