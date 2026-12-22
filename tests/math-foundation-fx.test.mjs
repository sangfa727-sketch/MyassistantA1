import test from "node:test";
import assert from "node:assert/strict";
import {
  convertCurrencyAmount, calculateFxPipValue, calculateFxMarginRequirement, calculateFxTradingCost
} from "../lib/math-foundation/fx.mjs";

test("currency conversion uses explicit target-per-source rate and supports signed amounts", () => {
  const result = convertCurrencyAmount({ amount: "100", rate: "1.25", fromCurrency: "EUR", toCurrency: "USD" });
  assert.equal(result.convertedAmount, "125");
  assert.equal(result.rateConvention, "toCurrency units per one fromCurrency unit");
  assert.equal(convertCurrencyAmount({ amount: "-10", rate: "2", fromCurrency: "USD", toCurrency: "JPY" }).convertedAmount, "-20");
});

test("currency conversion rejects invalid currency codes, non-positive rates and unexpected fields", () => {
  assert.throws(() => convertCurrencyAmount({ amount: "10", rate: "0", fromCurrency: "EUR", toCurrency: "USD" }), { code: "INVALID_FX_VALUE" });
  assert.throws(() => convertCurrencyAmount({ amount: "10", rate: "1", fromCurrency: "eur", toCurrency: "USD" }), { code: "INVALID_CURRENCY_CODE" });
  assert.throws(() => convertCurrencyAmount({ amount: "10", rate: "1", fromCurrency: "EUR", toCurrency: "USD", extra: true }), { code: "UNEXPECTED_FX_FIELD" });
});

test("FX pip value derives quote-currency value from lots, contract size and explicit pip size", () => {
  const result = calculateFxPipValue({ pair: "EURUSD", lots: "1", contractSize: "100000", pipSize: "0.0001", quoteToAccountRate: "1", accountCurrency: "USD" });
  assert.equal(result.pipValueQuote, "10");
  assert.equal(result.pipValueAccount, "10");
  const jpy = calculateFxPipValue({ pair: "USDJPY", lots: "0.5", pipSize: "0.01", quoteToAccountRate: "0.0067", accountCurrency: "USD" });
  assert.equal(jpy.pipValueQuote, "500");
  assert.equal(jpy.pipValueAccount, "3.35");
});

test("FX pip value requires explicit positive conversion, pip size and valid pair", () => {
  assert.throws(() => calculateFxPipValue({ pair: "EURUSD", lots: "1", pipSize: "0.0001", accountCurrency: "USD" }), { code: "MISSING_FX_RATE" });
  assert.throws(() => calculateFxPipValue({ pair: "EURUSD", lots: "1", pipSize: "0", quoteToAccountRate: "1", accountCurrency: "USD" }), { code: "INVALID_FX_VALUE" });
  assert.throws(() => calculateFxPipValue({ pair: "EUR", lots: "1", pipSize: "0.0001", quoteToAccountRate: "1", accountCurrency: "USD" }), { code: "INVALID_FX_PAIR" });
});

test("FX margin computes notional and leverage-based margin in account currency", () => {
  const result = calculateFxMarginRequirement({
    pair: "EURUSD", lots: "1", contractSize: "100000", price: "1.1",
    leverage: "100", quoteToAccountRate: "1", accountCurrency: "USD"
  });
  assert.equal(result.baseUnits, "100000");
  assert.equal(result.quoteNotional, "110000");
  assert.equal(result.marginQuote, "1100");
  assert.equal(result.marginRequiredAccount, "1100");
});

test("FX margin validates leverage and uses supplied quote conversion", () => {
  const result = calculateFxMarginRequirement({
    pair: "GBPJPY", lots: "0.2", price: "190", leverage: "50", quoteToAccountRate: "0.0067", accountCurrency: "USD"
  });
  assert.equal(result.quoteNotional, "3800000");
  assert.equal(result.marginRequiredAccount, "509.2");
  assert.throws(() => calculateFxMarginRequirement({ pair: "EURUSD", lots: "1", price: "1.1", leverage: "100", accountCurrency: "USD" }), { code: "MISSING_FX_RATE" });
  assert.throws(() => calculateFxMarginRequirement({ pair: "EURUSD", lots: "1", price: "1.1", leverage: "0", quoteToAccountRate: "1", accountCurrency: "USD" }), { code: "INVALID_FX_VALUE" });
  assert.throws(() => calculateFxMarginRequirement({ pair: "EURUSD", lots: "1", price: "1.1", leverage: "1001", quoteToAccountRate: "1", accountCurrency: "USD" }), { code: "FX_LEVERAGE_LIMIT" });
});

test("FX trading cost separates spread and round-turn commission", () => {
  const result = calculateFxTradingCost({
    pair: "EURUSD", lots: "2", spreadPips: "1.2", pipSize: "0.0001",
    quoteToAccountRate: "1", accountCurrency: "USD", roundTurnCommissionPerLotAccount: "7"
  });
  assert.equal(result.spreadCostQuote, "24");
  assert.equal(result.spreadCostAccount, "24");
  assert.equal(result.commissionAccount, "14");
  assert.equal(result.totalRoundTurnCostAccount, "38");
});

test("FX trading cost rejects negative costs and handles zero spread", () => {
  const zero = calculateFxTradingCost({ pair: "EURUSD", lots: "0.1", spreadPips: "0", pipSize: "0.0001", quoteToAccountRate: "1", accountCurrency: "USD" });
  assert.equal(zero.totalRoundTurnCostAccount, "0");
  assert.throws(() => calculateFxTradingCost({ pair: "EURUSD", lots: "1", spreadPips: "1", pipSize: "0.0001", accountCurrency: "USD" }), { code: "MISSING_FX_RATE" });
  assert.throws(() => calculateFxTradingCost({ pair: "EURUSD", lots: "1", spreadPips: "-1", pipSize: "0.0001", quoteToAccountRate: "1", accountCurrency: "USD" }), { code: "INVALID_FX_VALUE" });
});
