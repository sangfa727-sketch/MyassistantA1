import test from "node:test";
import assert from "node:assert/strict";
import { calculateCurrencyCorrelation } from "../lib/math-foundation/currency-correlation.mjs";

test("FX correlation detects perfectly aligned and inverse return series", () => {
  const result = calculateCurrencyCorrelation({ series: [
    { pair: "EURUSD", prices: ["100", "110", "99", "108.9", "98.01"] },
    { pair: "GBPUSD", prices: ["200", "220", "198", "217.8", "196.02"] },
    { pair: "USDJPY", prices: ["100", "90", "99", "89.1", "98.01"] }
  ] });
  assert.equal(result.returnObservationCount, 4);
  assert.equal(result.matrix[0].correlations[1], "1");
  assert.equal(result.matrix[0].correlations[2], "-1");
  assert.equal(result.matrix[0].correlations[0], "1");
  assert.ok(Object.isFrozen(result.matrix));
});

test("FX correlation handles constant returns as undefined correlation", () => {
  const result = calculateCurrencyCorrelation({ series: [
    { pair: "EURUSD", prices: ["1", "2", "3", "4"] },
    { pair: "GBPUSD", prices: ["1", "1", "1", "1"] }
  ] });
  assert.equal(result.matrix[0].correlations[1], null);
  assert.equal(result.matrix[1].correlations[0], null);
});

test("FX correlation validates alignment, duplicates, price positivity and fields", () => {
  const base = [
    { pair: "EURUSD", prices: ["1", "2", "3", "4"] },
    { pair: "GBPUSD", prices: ["2", "3", "4", "5"] }
  ];
  assert.throws(() => calculateCurrencyCorrelation({ series: [base[0], { ...base[1], prices: ["1", "2", "3", "4", "5"] }] }), { code: "MISALIGNED_CORRELATION_SERIES" });
  assert.throws(() => calculateCurrencyCorrelation({ series: [base[0], base[0]] }), { code: "DUPLICATE_FX_PAIR" });
  assert.throws(() => calculateCurrencyCorrelation({ series: [base[0], { pair: "USDJPY", prices: ["1", "2", "0", "4"] }] }), { code: "INVALID_CURRENCY_CORRELATION_PRICE" });
  assert.throws(() => calculateCurrencyCorrelation({ series: base, unknown: true }), { code: "UNEXPECTED_CURRENCY_CORRELATION_FIELD" });
});

test("FX correlation rejects insufficient, malformed and sparse observations", () => {
  assert.throws(() => calculateCurrencyCorrelation({ series: [
    { pair: "EURUSD", prices: ["1", "2", "3"] },
    { pair: "GBPUSD", prices: ["1", "2", "3"] }
  ] }), { code: "INSUFFICIENT_CORRELATION_OBSERVATIONS" });
  const sparse = new Array(4);
  sparse[1] = "2"; sparse[2] = "3"; sparse[3] = "4";
  assert.throws(() => calculateCurrencyCorrelation({ series: [
    { pair: "EURUSD", prices: ["1", "2", "3", "4"] },
    { pair: "GBPUSD", prices: sparse }
  ] }), { code: "INVALID_CURRENCY_CORRELATION_SERIES" });
  assert.throws(() => calculateCurrencyCorrelation({ series: [
    { pair: "EURUSD", prices: ["1", "2", "3", "4"] },
    { pair: "GBPUSD", prices: ["1", "2", "3", "4"] }
  ], minObservations: 2 }), { code: "INVALID_MIN_OBSERVATIONS" });
});
