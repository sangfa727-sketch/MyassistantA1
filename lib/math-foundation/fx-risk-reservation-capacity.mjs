import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const INPUT_FIELDS = new Set(["tenantId", "expectedTenantId", "accountId", "expectedAccountId", "accountCurrency", "openPositions", "reservations"]);
const POSITION_FIELDS = new Set(["positionId", "tenantId", "accountId", "status", "riskAmount", "currency"]);
const RESERVATION_FIELDS = new Set(["reservationId", "tenantId", "accountId", "status", "riskAmount", "currency"]);
const identifier = (value, field) => {
  if (typeof value !== "string" || value.length < 1 || value.length > 128) fail("INVALID_FX_CAPACITY_ID", field + " must be a non-empty string up to 128 characters.");
  return value;
};
const amount = (value, field) => {
  try {
    if (typeof value === "number" && !Number.isSafeInteger(value)) fail("UNSAFE_FX_CAPACITY_NUMBER", field + " must be a decimal string unless it is a safe integer.");
    const parsed = Decimal.from(value);
    if (parsed.compare("0") < 0) fail("INVALID_FX_CAPACITY_AMOUNT", field + " cannot be negative.");
    return parsed;
  } catch (error) {
    if (error instanceof MathFoundationError && error.code !== "INVALID_DECIMAL") throw error;
    fail("INVALID_FX_CAPACITY_AMOUNT", field + " must be a valid exact decimal.");
  }
};
const assertFields = (record, allowed, kind) => {
  if (!plain(record)) fail("INVALID_FX_CAPACITY_RECORD", kind + " records must be plain objects.");
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key !== "string") fail("INVALID_FX_CAPACITY_RECORD", kind + " records cannot contain symbol properties.");
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_FX_CAPACITY_RECORD", kind + " records must contain enumerable data properties only.");
    }
    if (!allowed.has(key)) fail("UNEXPECTED_FX_CAPACITY_FIELD", "Unexpected " + kind + " field: " + key + ".");
  }
  for (const key of allowed) if (!Object.hasOwn(record, key) || record[key] === undefined) {
    fail("MISSING_FX_CAPACITY_FIELD", "Missing " + kind + " field: " + key + ".");
  }
};
const scoped = (record, input, kind) => {
  if (record.tenantId !== input.expectedTenantId || record.accountId !== input.expectedAccountId) {
    fail("FX_CAPACITY_SCOPE_MISMATCH", kind + " record is outside the trusted tenant/account scope.");
  }
  if (record.currency !== input.accountCurrency) fail("FX_CAPACITY_CURRENCY_MISMATCH", kind + " risk currency must equal accountCurrency; conversion is never implicit.");
};

/**
 * Aggregates trusted open-position and active-reservation snapshots.
 * This is a pure snapshot calculator, not a lock, transaction, or concurrency primitive.
 */
export function calculateFxRiskReservationCapacity(input = {}) {
  assertFields(input, INPUT_FIELDS, "input");
  for (const key of ["tenantId", "expectedTenantId", "accountId", "expectedAccountId"]) identifier(input[key], key);
  if (input.tenantId !== input.expectedTenantId || input.accountId !== input.expectedAccountId) {
    fail("FX_CAPACITY_SCOPE_MISMATCH", "Requested tenant/account does not match trusted runtime scope.");
  }
  if (typeof input.accountCurrency !== "string" || !/^[A-Z]{3}$/.test(input.accountCurrency)) {
    fail("INVALID_FX_CAPACITY_CURRENCY", "accountCurrency must be an uppercase three-letter code validated against the approved ISO-4217 registry by the caller.");
  }
  if (!Array.isArray(input.openPositions) || !Array.isArray(input.reservations) ||
      input.openPositions.length > 10000 || input.reservations.length > 10000) {
    fail("INVALID_FX_CAPACITY_COLLECTION", "openPositions and reservations must be arrays with at most 10,000 records each.");
  }
  let openRisk = Decimal.from("0");
  let reservedRisk = Decimal.from("0");
  let openCount = 0;
  let reservedCount = 0;
  const positionIds = new Set();
  const reservationIds = new Set();
  for (const position of input.openPositions) {
    assertFields(position, POSITION_FIELDS, "position");
    const id = identifier(position.positionId, "positionId");
    if (positionIds.has(id)) fail("DUPLICATE_FX_CAPACITY_POSITION", "Duplicate positionId in snapshot.");
    positionIds.add(id);
    scoped(position, input, "Position");
    if (!["OPEN", "CLOSED"].includes(position.status)) fail("INVALID_FX_CAPACITY_STATUS", "Position status must be OPEN or CLOSED.");
    const risk = amount(position.riskAmount, "position.riskAmount");
    if (position.status === "OPEN") { openRisk = openRisk.add(risk); openCount += 1; }
  }
  for (const reservation of input.reservations) {
    assertFields(reservation, RESERVATION_FIELDS, "reservation");
    const id = identifier(reservation.reservationId, "reservationId");
    if (reservationIds.has(id)) fail("DUPLICATE_FX_CAPACITY_RESERVATION", "Duplicate reservationId in snapshot.");
    reservationIds.add(id);
    scoped(reservation, input, "Reservation");
    if (!["ACTIVE", "CONSUMED", "RELEASED", "EXPIRED"].includes(reservation.status)) {
      fail("INVALID_FX_CAPACITY_STATUS", "Reservation status is invalid.");
    }
    const risk = amount(reservation.riskAmount, "reservation.riskAmount");
    if (reservation.status === "ACTIVE") { reservedRisk = reservedRisk.add(risk); reservedCount += 1; }
  }
  return freeze({
    ok: true,
    version: "1.44.0",
    tenantId: input.tenantId,
    accountId: input.accountId,
    accountCurrency: input.accountCurrency,
    openRiskAmount: openRisk.toString(),
    reservedRiskAmount: reservedRisk.toString(),
    totalCommittedRiskAmount: openRisk.add(reservedRisk).toString(),
    openPositions: openCount,
    reservedPositions: reservedCount,
    totalCommittedPositions: openCount + reservedCount,
    methodology: freeze({
      arithmetic: "Exact Decimal aggregation; risk amounts must be non-negative and denominated in accountCurrency.",
      inclusion: "Only OPEN positions and ACTIVE reservations contribute to current capacity; CLOSED, CONSUMED, RELEASED and EXPIRED records remain excluded from current capacity.",
      trustBoundary: "All records, scope, status, risk amounts and currency must come from trusted server-side snapshots; caller must validate currency against its approved ISO-4217 registry.",
      concurrency: "Pure snapshot aggregation only. It does not guarantee snapshot consistency, persistence, locking, atomic admission or cross-process serialization. The caller must run aggregation and admission inside the same account-scoped transaction/CAS boundary."
    }),
    limitations: "No persistence, expiry transition, reservation creation, FX conversion, database concurrency guarantee, broker integration or order execution."
  });
}
