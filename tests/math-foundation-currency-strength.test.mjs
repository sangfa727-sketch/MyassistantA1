import test from "node:test";
import assert from "node:assert/strict";
import { calculateCurrencyStrength } from "../lib/math-foundation/currency-strength.mjs";

test("currency strength ranks relative currency contributions from a multi-pair basket", () => {
  const result = calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "1.1", endPrice: "1.111" },
    { pair: "GBPUSD", startPrice: "1.25", endPrice: "1.2375" },
    { pair: "EURGBP", startPrice: "0.88", endPrice: "0.8888" }
  ] });
  assert.equal(result.pairCount, 3);
  assert.equal(result.currencyCount, 3);
  assert.equal(result.rankings[0].currency, "EUR");
  assert.equal(result.rankings[0].rank, 1);
  assert.equal(result.rankings.find(row => row.currency === "GBP").strengthScore, "-1.000000");
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.rankings));
});

test("currency strength supports explicit pair weighting", () => {
  const equal = calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "1", endPrice: "1.1" },
    { pair: "EURGBP", startPrice: "1", endPrice: "0.9" }
  ] });
  const weighted = calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "1", endPrice: "1.1", weight: "3" },
    { pair: "EURGBP", startPrice: "1", endPrice: "0.9", weight: "1" }
  ] });
  assert.equal(equal.rankings.find(row => row.currency === "EUR").strengthScore, "0.000000");
  assert.equal(weighted.rankings.find(row => row.currency === "EUR").strengthScore, "5.000000");
});

test("currency strength validates pair count, duplicate pairs, invalid prices and fields", () => {
  assert.throws(() => calculateCurrencyStrength({ observations: [{ pair: "EURUSD", startPrice: "1", endPrice: "2" }] }), { code: "INVALID_CURRENCY_STRENGTH_SERIES" });
  assert.throws(() => calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "1", endPrice: "2" },
    { pair: "EURUSD", startPrice: "1", endPrice: "2" }
  ] }), { code: "DUPLICATE_FX_PAIR" });
  assert.throws(() => calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "0", endPrice: "2" },
    { pair: "GBPUSD", startPrice: "1", endPrice: "2" }
  ] }), { code: "INVALID_CURRENCY_STRENGTH_VALUE" });
  assert.throws(() => calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "1", endPrice: "2", broker: "x" },
    { pair: "GBPUSD", startPrice: "1", endPrice: "2" }
  ] }), { code: "UNEXPECTED_CURRENCY_STRENGTH_FIELD" });
  assert.throws(() => calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "1", endPrice: "2" },
    { pair: "USD/EUR", startPrice: "1", endPrice: "2" }
  ] }), { code: "INSUFFICIENT_CURRENCY_COVERAGE" });
});

test("currency strength rejects malformed inputs and sparse observations", () => {
  assert.throws(() => calculateCurrencyStrength({ observations: "EURUSD" }), { code: "INVALID_CURRENCY_STRENGTH_SERIES" });
  const sparse = new Array(2);
  sparse[1] = { pair: "GBPUSD", startPrice: "1", endPrice: "2" };
  assert.throws(() => calculateCurrencyStrength({ observations: sparse }), { code: "INVALID_CURRENCY_STRENGTH_SERIES" });
  assert.throws(() => calculateCurrencyStrength({ observations: [
    { pair: "EURUSD", startPrice: "1", endPrice: "2" },
    { pair: "GBPUSD", startPrice: "1", endPrice: "2" }
  ], unknown: true }), { code: "UNEXPECTED_CURRENCY_STRENGTH_FIELD" });
});
