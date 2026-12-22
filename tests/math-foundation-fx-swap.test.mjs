import test from "node:test";
import assert from "node:assert/strict";
import { calculateFxSwapRollover } from "../lib/math-foundation/fx-swap.mjs";

test("FX rollover calculates a signed annual financing debit over multiple days", () => {
  const result = calculateFxSwapRollover({
    pair: "EURUSD", lots: "1", price: "1.1", positionDirection: "long",
    annualFinancingRatePercent: "3.65", rolloverDays: 3, dayCountBasis: 365,
    quoteToAccountRate: "1", accountCurrency: "USD"
  });
  assert.equal(result.quoteNotional, "110000");
  assert.equal(result.financingAmountQuote, "33");
  assert.equal(result.financingAmountAccount, "33");
  assert.equal(result.cashFlowType, "debit");
});

test("FX rollover preserves negative financing as a credit and converts currency", () => {
  const result = calculateFxSwapRollover({
    pair: "GBPJPY", lots: "0.2", price: "190", positionDirection: "short",
    annualFinancingRatePercent: "-1.825", rolloverDays: 2, dayCountBasis: 365,
    quoteToAccountRate: "0.0067", accountCurrency: "USD"
  });
  assert.equal(result.quoteNotional, "3800000");
  assert.equal(result.financingAmountQuote, "-380");
  assert.equal(result.financingAmountAccount, "-2.546");
  assert.equal(result.cashFlowType, "credit");
});

test("FX rollover validates required market, account and calendar inputs", () => {
  const base = {
    pair: "EURUSD", lots: "1", price: "1.1", positionDirection: "long",
    annualFinancingRatePercent: "2", quoteToAccountRate: "1", accountCurrency: "USD"
  };
  assert.throws(() => calculateFxSwapRollover({ ...base, quoteToAccountRate: undefined }), { code: "MISSING_FX_RATE" });
  assert.throws(() => calculateFxSwapRollover({ ...base, positionDirection: "buy" }), { code: "INVALID_TRADE_DIRECTION" });
  assert.throws(() => calculateFxSwapRollover({ ...base, rolloverDays: 0 }), { code: "INVALID_ROLLOVER_DAYS" });
  assert.throws(() => calculateFxSwapRollover({ ...base, dayCountBasis: 252 }), { code: "INVALID_DAY_COUNT_BASIS" });
  assert.throws(() => calculateFxSwapRollover({ ...base, quoteToAccountRate: "0" }), { code: "INVALID_FX_SWAP_VALUE" });
  assert.throws(() => calculateFxSwapRollover({ ...base, unexpected: true }), { code: "UNEXPECTED_FX_SWAP_FIELD" });
});

test("FX rollover accepts zero rate and freezes auditable result and trace", () => {
  const result = calculateFxSwapRollover({
    pair: "EUR/USD", lots: "0.1", price: "1.2", positionDirection: "short",
    annualFinancingRatePercent: "0", quoteToAccountRate: "1", accountCurrency: "USD"
  });
  assert.equal(result.financingAmountAccount, "0");
  assert.equal(result.cashFlowType, "zero");
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.trace));
});
