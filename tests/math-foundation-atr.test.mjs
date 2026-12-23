import test from "node:test";
import assert from "node:assert/strict";
import { calculateATR } from "../lib/math-foundation/atr.mjs";

const candles = [
  { high: "10", low: "8", close: "9", timestamp: 1 },
  { high: "12", low: "9", close: "11", timestamp: 2 },
  { high: "13", low: "10", close: "12", timestamp: 3 }
];

test("ATR seeds with average true range and applies Wilder smoothing", () => {
  const result = calculateATR({ candles, period: 2, precision: 4 });
  assert.equal(result.value, "2.75");
  assert.equal(result.series.length, 2);
  assert.equal(result.series[0].trueRange, "3");
  assert.equal(result.series[0].atr, "2.5");
  assert.equal(result.series[1].atr, "2.75");
  assert.equal(result.atrPercent, "22.9167");
  assert.equal(result.volatilityRegime, "stable");
  assert.equal(result.baselineAtr, "2.5");
});

test("ATR true range includes overnight or session gaps", () => {
  const result = calculateATR({
    candles: [
      { high: "10", low: "8", close: "9" },
      { high: "15", low: "14", close: "14.5" }
    ],
    period: 1,
    precision: 2
  });
  assert.equal(result.series[1].trueRange, "6");
  assert.equal(result.value, "6");
  assert.equal(result.volatilityRegime, "expanding");
});

test("ATR reports insufficient baseline when only its seed observation exists", () => {
  const result = calculateATR({ candles: candles.slice(0, 2), period: 2 });
  assert.equal(result.value, "2.5");
  assert.equal(result.baselineAtr, null);
  assert.equal(result.expansionRatio, null);
  assert.equal(result.volatilityRegime, "insufficient-baseline");
});

test("ATR validates plain inputs, unknown fields, periods and thresholds", () => {
  assert.throws(() => calculateATR(null), { code: "INVALID_ATR_INPUT" });
  assert.throws(() => calculateATR({ ...{ candles }, extra: true }), { code: "UNEXPECTED_ATR_FIELD" });
  assert.throws(() => calculateATR({ candles, period: 0 }), { code: "INVALID_ATR_PERIOD" });
  assert.throws(() => calculateATR({ candles, period: 2, expansionThreshold: "1" }), { code: "INVALID_ATR_REGIME_THRESHOLD" });
  assert.throws(() => calculateATR({ candles, period: 2, contractionThreshold: "1" }), { code: "INVALID_ATR_REGIME_THRESHOLD" });
});

test("ATR rejects malformed OHLC, timestamps, sparse arrays and unknown candle fields", () => {
  assert.throws(() => calculateATR({ candles: [{ high: "8", low: "10", close: "9" }], period: 1 }), { code: "INVALID_ATR_OHLC" });
  assert.throws(() => calculateATR({ candles: [{ high: "10", low: "8", close: "9", timestamp: -1 }], period: 1 }), { code: "INVALID_ATR_TIMESTAMP" });
  assert.throws(() => calculateATR({ candles: [{ high: "10", low: "8", close: "9", volume: "1" }], period: 1 }), { code: "UNEXPECTED_ATR_FIELD" });
  const sparse = new Array(2);
  sparse[1] = candles[1];
  assert.throws(() => calculateATR({ candles: sparse, period: 1 }), { code: "INVALID_ATR_CANDLE_SERIES" });
});

test("ATR regime thresholds are compared before display rounding", () => {
  const result = calculateATR({
    candles: [
      { high: "10", low: "9", close: "9.5" },
      { high: "10.00004", low: "9.00004", close: "9.50004" },
      { high: "11.0001", low: "9.0001", close: "10.0001" }
    ],
    period: 1,
    precision: 0,
    expansionThreshold: "1.1"
  });
  assert.equal(result.value, "2");
  assert.equal(result.volatilityRegime, "expanding");
});

test("ATR output is deterministic and immutable", () => {
  const first = calculateATR({ candles, period: 2 });
  const second = calculateATR({ candles, period: 2 });
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.series), true);
  assert.equal(Object.isFrozen(first.series[0]), true);
});

test("ATR regime threshold comparison does not use a rounded display ratio", () => {
  const result = calculateATR({
    candles: [
      { high: "10", low: "6", close: "9" },
      { high: "10.799", low: "6", close: "9" }
    ],
    period: 1,
    precision: 0,
    expansionThreshold: "1.2"
  });
  assert.equal(result.expansionRatio, "1");
  assert.equal(result.volatilityRegime, "stable");
});
