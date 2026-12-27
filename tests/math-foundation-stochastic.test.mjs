import test from "node:test";
import assert from "node:assert/strict";
import { calculateStochastic, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const candles = [
  { high: "10", low: "0.5", close: "9" },
  { high: "11", low: "1", close: "10" },
  { high: "12", low: "2", close: "11" },
  { high: "13", low: "3", close: "12" },
  { high: "14", low: "4", close: "13" },
  { high: "15", low: "5", close: "14" }
];

test("Stochastic calculates raw %K, smoothed %K and %D with bounded rolling windows", () => {
  const result = calculateStochastic({ candles, kPeriod: 3, smoothKPeriod: 2, dPeriod: 2, precision: 6 });
  assert.equal(MATH_FOUNDATION_VERSION, "1.57.0");
  assert.equal(result.indicator, "Stochastic Oscillator");
  assert.equal(result.series[0].index, 4);
  assert.equal(result.series.length, 2);
  assert.equal(result.rawK, "91.666667");
  assert.equal(result.percentK, "91.666667");
  assert.equal(result.percentD, "91.666667");
  assert.equal(result.zone, "overbought");
  assert.equal(result.crossover, "no-crossover");
});

test("Stochastic returns 50 for a zero high-low range and detects insufficient crossover history", () => {
  const flat = Array.from({ length: 3 }, () => ({ high: "10", low: "10", close: "10" }));
  const result = calculateStochastic({ candles: flat, kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 });
  assert.equal(result.rawK, "50");
  assert.equal(result.percentK, "50");
  assert.equal(result.percentD, "50");
  assert.equal(result.zone, "neutral");
  assert.equal(result.crossover, "insufficient-history");
});

test("Stochastic classifies oversold and supports optional OHLC timestamps", () => {
  const falling = [
    { open: "10", high: "11", low: "9", close: "9", timestamp: 100 },
    { open: "9", high: "10", low: "8", close: "8", timestamp: 200 },
    { open: "8", high: "9", low: "7", close: "7", timestamp: 300 }
  ];
  const result = calculateStochastic({ candles: falling, kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 });
  assert.equal(result.zone, "oversold");
  assert.equal(result.series[0].timestamp, 300);
});

test("Stochastic is deterministic and deeply freezes output rows", () => {
  const first = calculateStochastic({ candles, kPeriod: 3, smoothKPeriod: 2, dPeriod: 2 });
  const second = calculateStochastic({ candles, kPeriod: 3, smoothKPeriod: 2, dPeriod: 2 });
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.series), true);
  assert.equal(Object.isFrozen(first.series[0]), true);
});

test("Stochastic validates period bounds, minimum history, precision and unknown fields", () => {
  assert.throws(() => calculateStochastic({ candles, kPeriod: 3, smoothKPeriod: 2, dPeriod: 2, extra: true }), e => e.code === "UNEXPECTED_STOCHASTIC_FIELD");
  assert.throws(() => calculateStochastic({ candles, kPeriod: 3, smoothKPeriod: 2, dPeriod: 5 }), e => e.code === "INVALID_STOCHASTIC_SERIES");
  assert.throws(() => calculateStochastic({ candles, kPeriod: 0 }), e => e.code === "INVALID_STOCHASTIC_PERIOD");
  assert.throws(() => calculateStochastic({ candles, kPeriod: 3, smoothKPeriod: 2, dPeriod: 2, precision: 13 }), e => e.code === "INVALID_PRECISION");
  const sparse = new Array(5);
  assert.throws(() => calculateStochastic({ candles: sparse, kPeriod: 3, smoothKPeriod: 2, dPeriod: 2 }), e => e.code === "INVALID_STOCHASTIC_SERIES");
});

test("Stochastic rejects invalid OHLC ordering, non-positive prices and excessive price scale", () => {
  assert.throws(() => calculateStochastic({ candles: Array.from({ length: 3 }, () => ({ high: "5", low: "6", close: "5" })), kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_OHLC");
  assert.throws(() => calculateStochastic({ candles: Array.from({ length: 3 }, () => ({ high: "5", low: "1", close: "0" })), kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_PRICE");
  assert.throws(() => calculateStochastic({ candles: Array.from({ length: 3 }, () => ({ high: "5.1234567", low: "1", close: "2" })), kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_PRICE_SCALE");
  assert.throws(() => calculateStochastic({ candles: Array.from({ length: 3 }, () => ({ high: "5", low: "1", close: "2", open: "6" })), kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_OHLC");
});


test("Stochastic detects bullish and bearish %K/%D crossovers", () => {
  const bullishCloses = [102.88, 94.87, 91.64, 88.06, 96.51, 98.99, 99.03, 100.17, 103.64, 103.96, 102.49, 99.76, 104.16, 95.44, 90.12, 88.08];
  const bearishCloses = [107.35, 115.63, 117.89, 123.52, 115.07, 106.29, 103.09, 113.26, 112.34, 111.61, 118.17, 107.37, 104.47, 105.79, 98.33, 92.47];
  const toCandles = values => values.map(close => ({ high: (close + 5).toFixed(2), low: (close - 5).toFixed(2), close: close.toFixed(2) }));
  assert.equal(calculateStochastic({ candles: toCandles(bullishCloses), kPeriod: 3, smoothKPeriod: 2, dPeriod: 2 }).crossover, "bullish-crossover");
  assert.equal(calculateStochastic({ candles: toCandles(bearishCloses), kPeriod: 3, smoothKPeriod: 2, dPeriod: 2 }).crossover, "bearish-crossover");
});


test("Stochastic crossover uses internal values before display rounding", () => {
  const closes = ["5", "5", "5", "5", "5.000001"];
  const tinyMove = closes.map(close => ({ high: "10", low: "0.000001", close }));
  const result = calculateStochastic({ candles: tinyMove, kPeriod: 3, smoothKPeriod: 1, dPeriod: 2, precision: 0 });
  assert.equal(result.percentK, "50");
  assert.equal(result.percentD, "50");
  assert.equal(result.crossover, "bullish-crossover");
});


test("Stochastic default periods require exactly enough candles for the first complete %D", () => {
  const defaults = Array.from({ length: 18 }, (_, i) => ({ high: String(20 + i), low: String(10 + i), close: String(15 + i) }));
  const result = calculateStochastic({ candles: defaults });
  assert.equal(result.kPeriod, 14);
  assert.equal(result.smoothKPeriod, 3);
  assert.equal(result.dPeriod, 3);
  assert.equal(result.series.length, 1);
  assert.equal(result.series[0].index, 17);
  assert.throws(() => calculateStochastic({ candles: defaults.slice(0, 17) }), e => e.code === "INVALID_STOCHASTIC_SERIES");
});

test("Stochastic rejects invalid timestamps and non-plain candles", () => {
  const invalidTimestamp = Array.from({ length: 3 }, () => ({ high: "5", low: "1", close: "2", timestamp: -1 }));
  assert.throws(() => calculateStochastic({ candles: invalidTimestamp, kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_TIMESTAMP");
  const invalidCandle = Array.from({ length: 3 }, () => new Date());
  assert.throws(() => calculateStochastic({ candles: invalidCandle, kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_INPUT");
});


test("Stochastic rejects hostile top-level and candle getters without executing them", () => {
  let topLevelGetterExecuted = false;
  const hostileInput = { kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 };
  Object.defineProperty(hostileInput, "candles", { enumerable: true, get() { topLevelGetterExecuted = true; return candles; } });
  assert.throws(() => calculateStochastic(hostileInput), e => e.code === "INVALID_STOCHASTIC_INPUT");
  assert.equal(topLevelGetterExecuted, false);

  let candleGetterExecuted = false;
  const hostileCandle = { high: "5", low: "1", close: "2" };
  Object.defineProperty(hostileCandle, "open", { enumerable: true, get() { candleGetterExecuted = true; return "2"; } });
  assert.throws(() => calculateStochastic({ candles: [hostileCandle, ...candles.slice(0, 2)], kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_INPUT");
  assert.equal(candleGetterExecuted, false);
});

test("Stochastic rejects symbol and non-enumerable properties on input and candle records", () => {
  const symbolInput = { candles, kPeriod: 3, smoothKPeriod: 1, dPeriod: 1, [Symbol("hidden")]: true };
  assert.throws(() => calculateStochastic(symbolInput), e => e.code === "INVALID_STOCHASTIC_INPUT");

  const hiddenInput = { candles, kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 };
  Object.defineProperty(hiddenInput, "hidden", { value: true });
  assert.throws(() => calculateStochastic(hiddenInput), e => e.code === "INVALID_STOCHASTIC_INPUT");

  const symbolCandle = { high: "5", low: "1", close: "2", [Symbol("hidden")]: true };
  assert.throws(() => calculateStochastic({ candles: [symbolCandle, ...candles.slice(0, 2)], kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_INPUT");

  const hiddenCandle = { high: "5", low: "1", close: "2" };
  Object.defineProperty(hiddenCandle, "hidden", { value: true });
  assert.throws(() => calculateStochastic({ candles: [hiddenCandle, ...candles.slice(0, 2)], kPeriod: 3, smoothKPeriod: 1, dPeriod: 1 }), e => e.code === "INVALID_STOCHASTIC_INPUT");
});

test("Stochastic rejects candle array accessors, custom properties and symbols", () => {
  let getterExecuted = false;
  const accessorArray = [ ...candles ];
  Object.defineProperty(accessorArray, "0", { enumerable: true, get() { getterExecuted = true; return candles[0]; } });
  assert.throws(() => calculateStochastic({ candles: accessorArray }), e => e.code === "INVALID_STOCHASTIC_SERIES");
  assert.equal(getterExecuted, false);

  const customArray = [ ...candles ];
  customArray.extra = true;
  assert.throws(() => calculateStochastic({ candles: customArray }), e => e.code === "INVALID_STOCHASTIC_SERIES");

  const symbolArray = [ ...candles ];
  symbolArray[Symbol("hidden")] = true;
  assert.throws(() => calculateStochastic({ candles: symbolArray }), e => e.code === "INVALID_STOCHASTIC_SERIES");
});
