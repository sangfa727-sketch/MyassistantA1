import { MathFoundationError } from "./decimal.mjs";
import { calculateFxRiskReservationCapacity } from "./fx-risk-reservation-capacity.mjs";
import { evaluateFxRiskAdmission } from "./fx-risk-admission.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const INPUT_FIELDS = new Set(["capacityInput", "admissionInput"]);
const ADMISSION_FIELDS = new Set([
  "accountId", "expectedAccountId", "accountCurrency", "riskAmountsCurrency",
  "snapshotCapturedAtMs", "nowMs", "maxSnapshotAgeMs", "riskGate",
  "proposedRiskAmount", "maxAggregateRiskAmount", "maxOpenPositions"
]);

function assertDataObject(value, allowed, code, label) {
  if (!plain(value)) fail(code, label + " must be a plain object.");
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail(code, label + " cannot contain symbol properties.");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail(code, label + " must contain enumerable data properties only.");
    }
    if (!allowed.has(key)) fail(code, "Unexpected " + label + " field: " + key + ".");
  }
}

/**
 * Composes trusted capacity aggregation with the existing fail-closed admission evaluator.
 * This remains a pure calculation: the caller must provide one consistent trusted snapshot
 * and perform read/evaluate/reserve inside the same account-scoped transaction or CAS boundary.
 */
export function evaluateFxRiskReservationAdmission(input = {}) {
  assertDataObject(input, INPUT_FIELDS, "INVALID_FX_RESERVATION_ADMISSION_INPUT", "input");
  for (const key of INPUT_FIELDS) if (!Object.hasOwn(input, key) || input[key] === undefined) {
    fail("MISSING_FX_RESERVATION_ADMISSION_FIELD", "Missing required field: " + key + ".");
  }
  assertDataObject(input.admissionInput, ADMISSION_FIELDS, "INVALID_FX_RESERVATION_ADMISSION_POLICY", "admissionInput");
  for (const key of ADMISSION_FIELDS) if (!Object.hasOwn(input.admissionInput, key) || input.admissionInput[key] === undefined) {
    fail("MISSING_FX_RESERVATION_ADMISSION_POLICY_FIELD", "Missing admission policy field: " + key + ".");
  }

  const capacity = calculateFxRiskReservationCapacity(input.capacityInput);
  if (input.admissionInput.accountId !== capacity.accountId ||
      input.admissionInput.expectedAccountId !== capacity.accountId ||
      input.admissionInput.accountCurrency !== capacity.accountCurrency) {
    fail("FX_RESERVATION_ADMISSION_SCOPE_MISMATCH",
      "Admission account and currency must match the trusted capacity snapshot.");
  }

  const admission = evaluateFxRiskAdmission({
    ...input.admissionInput,
    openRiskAmount: capacity.openRiskAmount,
    reservedRiskAmount: capacity.reservedRiskAmount,
    openPositions: capacity.openPositions,
    reservedPositions: capacity.reservedPositions
  });

  return freeze({
    ok: true,
    version: "1.45.0",
    decision: admission.decision,
    allowNewTrade: admission.allowNewTrade,
    accountId: capacity.accountId,
    accountCurrency: capacity.accountCurrency,
    capacity,
    admission,
    methodology: freeze({
      composition: "Open risk, active reservation risk, open position count and active reservation count are derived from the trusted capacity snapshot; callers cannot override these aggregate values.",
      consistency: "Capacity and admission calculations are pure. The caller must source both from one consistent account-scoped snapshot and execute admission plus reservation insertion atomically.",
      trustBoundary: "Tenant/account identity, record statuses, risk amounts, currencies, snapshot time, risk gate and policy limits must be authenticated or loaded from trusted server-side state.",
      limitation: "This composition does not persist reservations, create idempotency records, lock capacity, serialize concurrent requests, transition reservation lifecycle, or create paper positions."
    })
  });
}
