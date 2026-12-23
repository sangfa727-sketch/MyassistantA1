import test from "node:test";
import assert from "node:assert/strict";
import { calculateADX } from "../lib/math-foundation/adx.mjs";
import { MathFoundationError } from "../lib/math-foundation/decimal.mjs";

const risingCandles = [
  { high: "11", low: "9", close: "10", timestamp: 1 },
  { high: "12", low: "10", close: "11", timestamp: 2 },
  { high: "13", low: "11", close: "12", timestamp: 3 },
  { high: "14", low: "12", close: "13", timestamp: 4 },
  { high: "15", low: "13", close: "14", timestamp: 5 },
  { high: "16", low: "14", close: "15", timestamp: 6 }
];

test("ADX uses Wilder DMI and requires two full periods before its first value", () => {
  const result = calculateADX({ candles: risingCandles, period: 2, precision: 4 });
  assert.equal(result.indicator, "ADX");
  assert.equal(result.series[0].index, 3);
  assert.equal(result.value, "100");
  assert.equal(result.plusDI, "33.3333");
  assert.equal(result.minusDI, "0");
  assert.equal(result.direction, "bullish");
  assert.equal(result.trendStrength, "strong-trend");
  assert.equal(result.series.length, 3);
});

test("flat candles produce neutral direction and zero ADX without division by zero", () => {
  const candles = Array.from({ length: 4 }, () => ({ high: "10", low: "10", close: "10" }));
  const result = calculateADX({ candles, period: 2 });
  assert.equal(result.value, "0");
  assert.equal(result.plusDI, "0");
  assert.equal(result.minusDI, "0");
  assert.equal(result.direction, "neutral");
  assert.equal(result.trendStrength, "weak-trend");
});

test("ADX applies custom trend-strength thresholds before display rounding", () => {
  const result = calculateADX({
    candles: risingCandles,
    period: 2,
    weakTrendThreshold: "99",
    strongTrendThreshold: "100"
  });
  assert.equal(result.trendStrength, "strong-trend");
});

test("ADX output and series are immutable and deterministic", () => {
  const first = calculateADX({ candles: risingCandles, period: 2 });
  const second = calculateADX({ candles: risingCandles, period: 2 });
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.series), true);
  assert.equal(Object.isFrozen(first.series[0]), true);
});

test("ADX rejects malformed periods, insufficient and sparse candle arrays", () => {
  assert.throws(() => calculateADX({ candles: risingCandles, period: 1 }), (error) => error.code === "INVALID_ADX_PERIOD");
  assert.throws(() => calculateADX({ candles: risingCandles.slice(0, 3), period: 2 }), (error) => error.code === "INVALID_ADX_CANDLES");
  const sparse = new Array(4);
  assert.throws(() => calculateADX({ candles: sparse, period: 2 }), (error) => error.code === "INVALID_ADX_CANDLES");
  assert.throws(() => calculateADX({ candles: risingCandles, period: 2, extra: true }), (error) => error.code === "UNEXPECTED_ADX_FIELD");
});

test("ADX rejects invalid OHLC, timestamps, thresholds and precision", () => {
  assert.throws(() => calculateADX({
    candles: [{ high: "9", low: "10", close: "10" }, ...risingCandles.slice(1)],
    period: 2
  }), (error) => error.code === "INVALID_ADX_OHLC");
  assert.throws(() => calculateADX({
    candles: [{ ...risingCandles[0], timestamp: -1 }, ...risingCandles.slice(1)],
    period: 2
  }), (error) => error.code === "INVALID_ADX_TIMESTAMP");
  assert.throws(() => calculateADX({ candles: risingCandles, period: 2, weakTrendThreshold: "25", strongTrendThreshold: "20" }), (error) => error.code === "INVALID_ADX_THRESHOLD");
  assert.throws(() => calculateADX({ candles: risingCandles, period: 2, precision: 27 }), (error) => error.code === "INVALID_PRECISION");
});

test("ADX rejects non-plain candle objects and unexpected candle fields", () => {
  const custom = Object.assign(Object.create({ inherited: true }), { high: "11", low: "9", close: "10" });
  assert.throws(() => calculateADX({ candles: [custom, ...risingCandles.slice(1)], period: 2 }), MathFoundationError);
  assert.throws(() => calculateADX({ candles: [{ ...risingCandles[0], volume: "1" }, ...risingCandles.slice(1)], period: 2 }), (error) => error.code === "UNEXPECTED_ADX_FIELD");
});
