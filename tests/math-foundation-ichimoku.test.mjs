import test from "node:test";
import assert from "node:assert/strict";
import { calculateIchimoku, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

// Leading spans are calculated at the source candle; historical cloud alignment is tested separately below.
const candles = Array.from({ length: 80 }, (_, i) => {
  const center = 100 + i;
  return { high: String(center + 5), low: String(center - 5), close: String(center + 2), timestamp: i + 1 };
});

test("Ichimoku calculates five lines and separates projected from historical cloud", () => {
  const result = calculateIchimoku({ candles, conversionPeriod: 3, basePeriod: 5, spanBPeriod: 7, displacement: 2, precision: 4 });
  assert.equal(MATH_FOUNDATION_VERSION, "1.57.0");
  assert.equal(result.indicator, "Ichimoku Kinko Hyo");
  assert.equal(result.tenkanSen, "178");
  assert.equal(result.kijunSen, "177");
  assert.equal(result.senkouSpanA, "177.5");
  assert.equal(result.senkouSpanB, "176");
  assert.equal(result.leadingCloud, "bullish");
  assert.equal(result.leadingCloudProjectedIndex, 81);
  assert.equal(result.historicalCloudA, "175.5");
  assert.equal(result.historicalCloudB, "174");
  assert.equal(result.historicalCloud, "bullish");
  assert.equal(result.pricePosition, "above-cloud");
  assert.equal(result.trend, "bullish");
  assert.equal(result.chikouSpan, "181");
  assert.equal(result.chikouProjectedIndex, 77);
});

test("Ichimoku uses conventional defaults", () => {
  const result = calculateIchimoku({ candles });
  assert.equal(result.conversionPeriod, 9);
  assert.equal(result.basePeriod, 26);
  assert.equal(result.spanBPeriod, 52);
  assert.equal(result.displacement, 26);
  assert.equal(result.series.length, 80);
  assert.equal(result.series[0].tenkanSen, null);
  assert.equal(result.series[51].senkouSpanB, "125.5");
  assert.equal(result.series[79].leadingCloudProjectedIndex, 105);
});

test("Ichimoku marks historical cloud unavailable until displacement history exists", () => {
  const result = calculateIchimoku({ candles: candles.slice(0, 8), conversionPeriod: 3, basePeriod: 5, spanBPeriod: 7, displacement: 26 });
  assert.equal(result.historicalCloud, null);
  assert.equal(result.pricePosition, "insufficient-history");
  assert.equal(result.trend, "insufficient-history");
  assert.equal(result.currentCloudTop, null);
  assert.equal(result.series[7].historicalCloudA, null);
});

test("Ichimoku detects price inside and below historical cloud", () => {
  const flat = Array.from({ length: 12 }, () => ({ high: "110", low: "90", close: "100" }));
  const inside = calculateIchimoku({ candles: flat, conversionPeriod: 2, basePeriod: 3, spanBPeriod: 4, displacement: 2 });
  assert.equal(inside.pricePosition, "inside-cloud");
  assert.equal(inside.trend, "neutral");
  const falling = Array.from({ length: 12 }, (_, i) => ({ high: String(120 - i), low: String(100 - i), close: String(110 - i) }));
  const below = calculateIchimoku({ candles: falling, conversionPeriod: 2, basePeriod: 3, spanBPeriod: 4, displacement: 2 });
  assert.equal(below.pricePosition, "below-cloud");
  assert.equal(below.trend, "bearish");
});

test("Ichimoku output is deterministic and deeply immutable", () => {
  const a = calculateIchimoku({ candles, conversionPeriod: 3, basePeriod: 5, spanBPeriod: 7, displacement: 2 });
  const b = calculateIchimoku({ candles, conversionPeriod: 3, basePeriod: 5, spanBPeriod: 7, displacement: 2 });
  assert.deepEqual(a, b);
  assert.equal(Object.isFrozen(a), true);
  assert.equal(Object.isFrozen(a.series), true);
  assert.equal(Object.isFrozen(a.series[0]), true);
});

test("Ichimoku rejects invalid periods, insufficient input and unexpected fields", () => {
  assert.throws(() => calculateIchimoku({ candles, extra: true }), e => e.code === "UNEXPECTED_ICHIMOKU_FIELD");
  assert.throws(() => calculateIchimoku({ candles, conversionPeriod: 0 }), e => e.code === "INVALID_ICHIMOKU_PERIOD");
  assert.throws(() => calculateIchimoku({ candles: candles.slice(0, 51) }), e => e.code === "INVALID_ICHIMOKU_SERIES");
  assert.throws(() => calculateIchimoku({ candles, precision: 13 }), e => e.code === "INVALID_PRECISION");
  assert.throws(() => calculateIchimoku({ candles, displacement: 501 }), e => e.code === "INVALID_ICHIMOKU_PERIOD");
  assert.throws(() => calculateIchimoku(null), e => e.code === "INVALID_ICHIMOKU_INPUT");
});

test("Ichimoku validates OHLC, positive prices, scale, timestamps and sparse arrays", () => {
  const make = candle => Array.from({ length: 3 }, () => candle);
  assert.throws(() => calculateIchimoku({ candles: make({ high: "5", low: "6", close: "5" }), conversionPeriod: 1, basePeriod: 2, spanBPeriod: 3 }), e => e.code === "INVALID_ICHIMOKU_OHLC");
  assert.throws(() => calculateIchimoku({ candles: make({ high: "5", low: "1", close: "0" }), conversionPeriod: 1, basePeriod: 2, spanBPeriod: 3 }), e => e.code === "INVALID_ICHIMOKU_PRICE");
  assert.throws(() => calculateIchimoku({ candles: make({ high: "5.1234567", low: "1", close: "2" }), conversionPeriod: 1, basePeriod: 2, spanBPeriod: 3 }), e => e.code === "INVALID_ICHIMOKU_PRICE_SCALE");
  assert.throws(() => calculateIchimoku({ candles: make({ high: "5", low: "1", close: "2", timestamp: -1 }), conversionPeriod: 1, basePeriod: 2, spanBPeriod: 3 }), e => e.code === "INVALID_ICHIMOKU_TIMESTAMP");
  assert.throws(() => calculateIchimoku({ candles: new Array(52) }), e => e.code === "INVALID_ICHIMOKU_SERIES");
});


test("Ichimoku rejects hostile top-level getters without executing them", () => {
  let executed = false;
  const input = { candles, conversionPeriod: 3, basePeriod: 5, spanBPeriod: 7 };
  Object.defineProperty(input, "candles", { enumerable: true, get() { executed = true; return candles; } });
  assert.throws(() => calculateIchimoku(input), { code: "INVALID_ICHIMOKU_INPUT" });
  assert.equal(executed, false);
});

test("Ichimoku rejects symbol and hidden properties on input and candle records", () => {
  const symbolInput = { candles };
  Object.defineProperty(symbolInput, Symbol("hidden"), { value: true });
  assert.throws(() => calculateIchimoku(symbolInput), { code: "INVALID_ICHIMOKU_INPUT" });

  const hiddenInput = { candles };
  Object.defineProperty(hiddenInput, "hidden", { value: true });
  assert.throws(() => calculateIchimoku(hiddenInput), { code: "INVALID_ICHIMOKU_INPUT" });

  let executed = false;
  const hostileCandle = { high: "5", low: "1", close: "3" };
  Object.defineProperty(hostileCandle, "high", { enumerable: true, get() { executed = true; return "5"; } });
  assert.throws(() => calculateIchimoku({ candles: Array.from({ length: 52 }, () => hostileCandle) }), { code: "INVALID_ICHIMOKU_INPUT" });
  assert.equal(executed, false);
});

test("Ichimoku rejects candle array accessors without executing them", () => {
  let executed = false;
  const hostile = candles.slice();
  Object.defineProperty(hostile, "0", { enumerable: true, get() { executed = true; return candles[0]; } });
  assert.throws(() => calculateIchimoku({ candles: hostile }), { code: "INVALID_ICHIMOKU_SERIES" });
  assert.equal(executed, false);
});

test("Ichimoku rejects custom and symbol properties on candle arrays", () => {
  const custom = candles.slice();
  custom.extra = true;
  assert.throws(() => calculateIchimoku({ candles: custom }), { code: "INVALID_ICHIMOKU_SERIES" });

  const symbol = candles.slice();
  Object.defineProperty(symbol, Symbol("hidden"), { value: true });
  assert.throws(() => calculateIchimoku({ candles: symbol }), { code: "INVALID_ICHIMOKU_SERIES" });
});
