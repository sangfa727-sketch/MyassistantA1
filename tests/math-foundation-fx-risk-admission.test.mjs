import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFxRiskAdmission } from "../lib/math-foundation/fx-risk-admission.mjs";
import { MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const base = {
  accountId: "acct-01",
  expectedAccountId: "acct-01",
  accountCurrency: "USD",
  riskAmountsCurrency: "USD",
  snapshotCapturedAtMs: 100000,
  nowMs: 102000,
  maxSnapshotAgeMs: 5000,
  riskGate: { status: "clear", allowNewTrades: true },
  openRiskAmount: "120",
  reservedRiskAmount: "30",
  proposedRiskAmount: "50",
  maxAggregateRiskAmount: "250",
  openPositions: 1,
  reservedPositions: 1,
  maxOpenPositions: 3
};

test("allows admission when trusted scope, freshness, upstream gate and capacity all pass", () => {
  const result = evaluateFxRiskAdmission(base);
  assert.equal(result.version, "1.44.0");
  assert.equal(MATH_FOUNDATION_VERSION, "1.51.0");
  assert.equal(result.decision, "allow");
  assert.equal(result.allowNewTrade, true);
  assert.equal(result.risk.projectedRiskAmount, "200");
  assert.equal(result.risk.projectedOpenPositions, 3);
  assert.ok(result.checks.every(check => check.state === "clear"));
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.checks));
});

test("denies mismatched risk currency and rejects malformed currency codes", () => {
  const mismatch = evaluateFxRiskAdmission({ ...base, riskAmountsCurrency: "EUR" });
  assert.equal(mismatch.decision, "deny");
  assert.equal(mismatch.allowNewTrade, false);
  assert.equal(mismatch.checks.find(check => check.key === "currency-consistency").state, "blocked");
  assert.throws(() => evaluateFxRiskAdmission({ ...base, accountCurrency: "usd" }), { code: "INVALID_FX_RISK_ADMISSION_CURRENCY" });
  assert.throws(() => evaluateFxRiskAdmission({ ...base, riskAmountsCurrency: "US" }), { code: "INVALID_FX_RISK_ADMISSION_CURRENCY" });
});

test("denies cross-account snapshots", () => {
  const result = evaluateFxRiskAdmission({ ...base, accountId: "acct-02" });
  assert.equal(result.decision, "deny");
  assert.equal(result.allowNewTrade, false);
  assert.equal(result.checks.find(check => check.key === "account-scope").state, "blocked");
});

test("denies stale and future snapshots", () => {
  const stale = evaluateFxRiskAdmission({ ...base, nowMs: 105001 });
  const future = evaluateFxRiskAdmission({ ...base, snapshotCapturedAtMs: 102001 });
  assert.equal(stale.checks.find(check => check.key === "snapshot-freshness").state, "blocked");
  assert.equal(future.checks.find(check => check.key === "snapshot-freshness").state, "blocked");
});

test("denies upstream warning or blocked risk gates", () => {
  for (const riskGate of [
    { status: "warning", allowNewTrades: false },
    { status: "blocked", allowNewTrades: false },
    { status: "clear", allowNewTrades: false }
  ]) {
    const result = evaluateFxRiskAdmission({ ...base, riskGate });
    assert.equal(result.decision, "deny");
    assert.equal(result.checks.find(check => check.key === "paper-risk-gate").state, "blocked");
  }
});

test("denies aggregate risk above limit but allows exact equality", () => {
  const equal = evaluateFxRiskAdmission({ ...base, maxAggregateRiskAmount: "200" });
  const over = evaluateFxRiskAdmission({ ...base, maxAggregateRiskAmount: "199.99" });
  assert.equal(equal.decision, "allow");
  assert.equal(over.decision, "deny");
  assert.equal(over.risk.projectedRiskAmount, "200");
});

test("counts open positions, reservations and the proposed position", () => {
  const equal = evaluateFxRiskAdmission({ ...base, maxOpenPositions: 3 });
  const over = evaluateFxRiskAdmission({ ...base, maxOpenPositions: 2 });
  assert.equal(equal.decision, "allow");
  assert.equal(over.decision, "deny");
  assert.equal(over.checks.find(check => check.key === "open-position-capacity").state, "blocked");
});

test("uses exact decimal aggregation and does not mutate input", () => {
  const input = { ...base, openRiskAmount: "0.1", reservedRiskAmount: "0.2", proposedRiskAmount: "0.3", maxAggregateRiskAmount: "0.6" };
  const before = JSON.stringify(input);
  const result = evaluateFxRiskAdmission(input);
  assert.equal(result.risk.projectedRiskAmount, "0.6");
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(result, evaluateFxRiskAdmission(input));
});

test("rejects malformed, unsafe and incomplete inputs", () => {
  assert.throws(() => evaluateFxRiskAdmission({ ...base, extra: true }), { code: "UNEXPECTED_FX_RISK_ADMISSION_FIELD" });
  const missingCurrency = { ...base }; delete missingCurrency.accountCurrency;
  assert.throws(() => evaluateFxRiskAdmission(missingCurrency), { code: "MISSING_FX_RISK_ADMISSION_FIELD" });
  assert.throws(() => evaluateFxRiskAdmission({ ...base, proposedRiskAmount: "0" }), { code: "INVALID_FX_RISK_ADMISSION_AMOUNT" });
  assert.throws(() => evaluateFxRiskAdmission({ ...base, maxAggregateRiskAmount: "0" }), { code: "INVALID_FX_RISK_ADMISSION_AMOUNT" });
  assert.throws(() => evaluateFxRiskAdmission({ ...base, reservedRiskAmount: "-1" }), { code: "INVALID_FX_RISK_ADMISSION_AMOUNT" });
  assert.throws(() => evaluateFxRiskAdmission({ ...base, nowMs: 1.5 }), { code: "INVALID_FX_RISK_ADMISSION_TIME" });
  assert.throws(() => evaluateFxRiskAdmission({ ...base, openPositions: -1 }), { code: "INVALID_FX_RISK_ADMISSION_COUNT" });
  assert.throws(() => evaluateFxRiskAdmission({ ...base, riskGate: { status: "unknown", allowNewTrades: true } }), { code: "INVALID_FX_RISK_ADMISSION_GATE" });
  const incomplete = { ...base }; delete incomplete.expectedAccountId;
  assert.throws(() => evaluateFxRiskAdmission(incomplete), { code: "MISSING_FX_RISK_ADMISSION_FIELD" });
});
