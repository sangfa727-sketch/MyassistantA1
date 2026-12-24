import test from "node:test";
import assert from "node:assert/strict";
import { calculateFxRiskReservationCapacity } from "../lib/math-foundation/fx-risk-reservation-capacity.mjs";

const base = {
  tenantId: "tenant-01", expectedTenantId: "tenant-01",
  accountId: "account-01", expectedAccountId: "account-01", accountCurrency: "USD",
  openPositions: [
    { positionId: "p-1", tenantId: "tenant-01", accountId: "account-01", status: "OPEN", riskAmount: "10.10", currency: "USD" },
    { positionId: "p-2", tenantId: "tenant-01", accountId: "account-01", status: "CLOSED", riskAmount: "500", currency: "USD" }
  ],
  reservations: [
    { reservationId: "r-1", tenantId: "tenant-01", accountId: "account-01", status: "ACTIVE", riskAmount: "2.20", currency: "USD" },
    { reservationId: "r-2", tenantId: "tenant-01", accountId: "account-01", status: "CONSUMED", riskAmount: "900", currency: "USD" },
    { reservationId: "r-3", tenantId: "tenant-01", accountId: "account-01", status: "RELEASED", riskAmount: "800", currency: "USD" },
    { reservationId: "r-4", tenantId: "tenant-01", accountId: "account-01", status: "EXPIRED", riskAmount: "700", currency: "USD" }
  ]
};

test("aggregates only open positions and active reservations with exact decimals", () => {
  const result = calculateFxRiskReservationCapacity(base);
  assert.equal(result.version, "1.45.0");
  assert.equal(result.openRiskAmount, "10.1");
  assert.equal(result.reservedRiskAmount, "2.2");
  assert.equal(result.totalCommittedRiskAmount, "12.3");
  assert.equal(result.openPositions, 1);
  assert.equal(result.reservedPositions, 1);
  assert.equal(result.totalCommittedPositions, 2);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.methodology));
});

test("is deterministic and does not mutate trusted snapshot inputs", () => {
  const before = JSON.stringify(base);
  const first = calculateFxRiskReservationCapacity(base);
  const second = calculateFxRiskReservationCapacity(base);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(base), before);
});

test("rejects cross-tenant or cross-account records and request scope mismatch", () => {
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, reservations: [{ ...base.reservations[0], tenantId: "tenant-02" }]
  }), { code: "FX_CAPACITY_SCOPE_MISMATCH" });
  assert.throws(() => calculateFxRiskReservationCapacity({ ...base, accountId: "account-02" }), { code: "FX_CAPACITY_SCOPE_MISMATCH" });
});

test("rejects currency mismatch rather than performing implicit conversion", () => {
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, openPositions: [{ ...base.openPositions[0], currency: "EUR" }]
  }), { code: "FX_CAPACITY_CURRENCY_MISMATCH" });
  assert.throws(() => calculateFxRiskReservationCapacity({ ...base, accountCurrency: "usd" }), { code: "INVALID_FX_CAPACITY_CURRENCY" });
});

test("rejects duplicate identities, invalid states, malformed records and unsafe amounts", () => {
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, openPositions: [base.openPositions[0], base.openPositions[0]]
  }), { code: "DUPLICATE_FX_CAPACITY_POSITION" });
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, reservations: [base.reservations[0], base.reservations[0]]
  }), { code: "DUPLICATE_FX_CAPACITY_RESERVATION" });
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, reservations: [{ ...base.reservations[0], status: "PENDING" }]
  }), { code: "INVALID_FX_CAPACITY_STATUS" });
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, openPositions: [{ ...base.openPositions[0], riskAmount: "-1" }]
  }), { code: "INVALID_FX_CAPACITY_AMOUNT" });
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, openPositions: [{ ...base.openPositions[0], riskAmount: 0.1 }]
  }), { code: "UNSAFE_FX_CAPACITY_NUMBER" });
  assert.throws(() => calculateFxRiskReservationCapacity({
    ...base, openPositions: [{ ...base.openPositions[0], extra: true }]
  }), { code: "UNEXPECTED_FX_CAPACITY_FIELD" });
});

test("rejects malformed collections and invalid top-level records", () => {
  assert.throws(() => calculateFxRiskReservationCapacity({ ...base, reservations: null }), { code: "INVALID_FX_CAPACITY_COLLECTION" });
  assert.throws(() => calculateFxRiskReservationCapacity(null), { code: "INVALID_FX_CAPACITY_RECORD" });
});

test("rejects accessor and symbol properties without invoking getters", () => {
  let invoked = false;
  const position = { ...base.openPositions[0] };
  Object.defineProperty(position, "riskAmount", { enumerable: true, get() { invoked = true; return "1"; } });
  assert.throws(() => calculateFxRiskReservationCapacity({ ...base, openPositions: [position] }), { code: "INVALID_FX_CAPACITY_RECORD" });
  assert.equal(invoked, false);
  const symbolRecord = { ...base.reservations[0], [Symbol("hidden")]: true };
  assert.throws(() => calculateFxRiskReservationCapacity({ ...base, reservations: [symbolRecord] }), { code: "INVALID_FX_CAPACITY_RECORD" });
});
