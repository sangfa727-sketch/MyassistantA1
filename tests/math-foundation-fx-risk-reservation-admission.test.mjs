import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFxRiskReservationAdmission } from "../lib/math-foundation/fx-risk-reservation-admission.mjs";

const capacityInput = {
  tenantId: "tenant-01", expectedTenantId: "tenant-01",
  accountId: "acct-01", expectedAccountId: "acct-01", accountCurrency: "USD",
  openPositions: [
    { positionId: "pos-01", tenantId: "tenant-01", accountId: "acct-01", status: "OPEN", riskAmount: "100.10", currency: "USD" },
    { positionId: "pos-02", tenantId: "tenant-01", accountId: "acct-01", status: "CLOSED", riskAmount: "900", currency: "USD" }
  ],
  reservations: [
    { reservationId: "res-01", tenantId: "tenant-01", accountId: "acct-01", status: "ACTIVE", riskAmount: "25.20", currency: "USD" },
    { reservationId: "res-02", tenantId: "tenant-01", accountId: "acct-01", status: "RELEASED", riskAmount: "800", currency: "USD" }
  ]
};
const admissionInput = {
  accountId: "acct-01", expectedAccountId: "acct-01",
  accountCurrency: "USD", riskAmountsCurrency: "USD",
  snapshotCapturedAtMs: 100000, nowMs: 102000, maxSnapshotAgeMs: 5000,
  riskGate: { status: "clear", allowNewTrades: true },
  proposedRiskAmount: "24.70", maxAggregateRiskAmount: "150",
  maxOpenPositions: 3
};

test("composes exact capacity totals into admission without caller-supplied aggregate overrides", () => {
  const result = evaluateFxRiskReservationAdmission({ capacityInput, admissionInput });
  assert.equal(result.version, "1.45.0");
  assert.equal(result.decision, "allow");
  assert.equal(result.capacity.openRiskAmount, "100.1");
  assert.equal(result.capacity.reservedRiskAmount, "25.2");
  assert.equal(result.admission.risk.projectedRiskAmount, "150");
  assert.equal(result.admission.risk.projectedOpenPositions, 3);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.capacity) && Object.isFrozen(result.admission));
});

test("denies when aggregate risk or position capacity is exceeded", () => {
  const risk = evaluateFxRiskReservationAdmission({
    capacityInput, admissionInput: { ...admissionInput, maxAggregateRiskAmount: "149.99" }
  });
  const positions = evaluateFxRiskReservationAdmission({
    capacityInput, admissionInput: { ...admissionInput, maxOpenPositions: 2 }
  });
  assert.equal(risk.decision, "deny");
  assert.equal(positions.decision, "deny");
});

test("rejects account or currency disagreement between capacity and admission scope", () => {
  assert.throws(() => evaluateFxRiskReservationAdmission({
    capacityInput, admissionInput: { ...admissionInput, accountId: "acct-02" }
  }), { code: "FX_RESERVATION_ADMISSION_SCOPE_MISMATCH" });
  assert.throws(() => evaluateFxRiskReservationAdmission({
    capacityInput, admissionInput: { ...admissionInput, accountCurrency: "EUR" }
  }), { code: "FX_RESERVATION_ADMISSION_SCOPE_MISMATCH" });
});

test("preserves upstream fail-closed gates and stale snapshot denial", () => {
  const gate = evaluateFxRiskReservationAdmission({
    capacityInput, admissionInput: { ...admissionInput, riskGate: { status: "warning", allowNewTrades: false } }
  });
  const stale = evaluateFxRiskReservationAdmission({
    capacityInput, admissionInput: { ...admissionInput, nowMs: 105001 }
  });
  assert.equal(gate.decision, "deny");
  assert.equal(stale.decision, "deny");
});

test("rejects unknown fields, accessors and missing policy fields", () => {
  assert.throws(() => evaluateFxRiskReservationAdmission({
    capacityInput, admissionInput: { ...admissionInput, openRiskAmount: "0" }
  }), { code: "INVALID_FX_RESERVATION_ADMISSION_POLICY" });
  const accessor = { ...admissionInput };
  Object.defineProperty(accessor, "riskGate", { enumerable: true, get() { throw new Error("must not execute"); } });
  assert.throws(() => evaluateFxRiskReservationAdmission({ capacityInput, admissionInput: accessor }),
    { code: "INVALID_FX_RESERVATION_ADMISSION_POLICY" });
  const missing = { ...admissionInput }; delete missing.maxOpenPositions;
  assert.throws(() => evaluateFxRiskReservationAdmission({ capacityInput, admissionInput: missing }),
    { code: "MISSING_FX_RESERVATION_ADMISSION_POLICY_FIELD" });
});

test("does not mutate trusted snapshots or admission policy", () => {
  const beforeCapacity = JSON.stringify(capacityInput);
  const beforeAdmission = JSON.stringify(admissionInput);
  evaluateFxRiskReservationAdmission({ capacityInput, admissionInput });
  assert.equal(JSON.stringify(capacityInput), beforeCapacity);
  assert.equal(JSON.stringify(admissionInput), beforeAdmission);
});
