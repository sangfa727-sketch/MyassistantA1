import test from "node:test";
import assert from "node:assert/strict";
import { calculateLiquiditySweeps, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const candles = [
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "9", high: "12", low: "8", close: "11" },
  { open: "9", high: "11", low: "8", close: "9" },
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "9", high: "13", low: "8.5", close: "11" },
  { open: "10", high: "11", low: "7", close: "9" },
  { open: "9", high: "10", low: "8", close: "9" }
];

test("Liquidity Sweeps detects buy-side wick sweep and bearish rejection", () => {
  const result = calculateLiquiditySweeps({ candles, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(MATH_FOUNDATION_VERSION, "1.44.0");
  assert.equal(result.version, "1.29.0");
  assert.equal(result.indicator, "Liquidity Sweep Analysis");
  assert.deepEqual(result.events.map(event => [event.index, event.liquiditySide, event.direction, event.level, event.extreme, event.close]), [
    [4, "buy-side", "bearish", "12", "13", "11"]
  ]);
  assert.equal(result.events[0].sweepDistance, "1");
  assert.equal(result.events[0].rejectionDistance, "1");
  assert.deepEqual(result.summary, { buySideSweepCount: 1, sellSideSweepCount: 0, totalSweepCount: 1 });
});

test("Liquidity Sweeps detects sell-side wick sweep and bullish rejection", () => {
  const data = [
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "9", high: "11", low: "7", close: "8" },
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "8", high: "9", low: "6", close: "8" },
    { open: "8", high: "9", low: "7", close: "8" }
  ];
  const result = calculateLiquiditySweeps({ candles: data, swingLeftBars: 1, swingRightBars: 1 });
  assert.deepEqual(result.events.map(event => [event.index, event.liquiditySide, event.direction, event.level, event.extreme, event.close]), [
    [4, "sell-side", "bullish", "7", "6", "8"]
  ]);
});

test("Liquidity Sweeps waits until after pivot confirmation and ignores close breakouts", () => {
  const data = [
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "10", high: "12", low: "9", close: "11" },
    { open: "10", high: "11", low: "8", close: "10" },
    { open: "11", high: "13", low: "9", close: "13" },
    { open: "11", high: "14", low: "9", close: "11" }
  ];
  const result = calculateLiquiditySweeps({ candles: data, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.swingHighs[0].confirmedAt, 2);
  assert.equal(result.events.length, 0);
});

test("Liquidity Sweeps emits at most one event per active level", () => {
  const data = [...candles.slice(0, 5), { open: "10", high: "14", low: "9", close: "11" }, { open: "10", high: "15", low: "9", close: "11" }];
  const result = calculateLiquiditySweeps({ candles: data, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.events.filter(event => event.liquiditySide === "buy-side").length, 1);
  assert.equal(result.events[0].swingIndex, 1);
});

test("Liquidity Sweeps can report both sides swept on one outside candle", () => {
  const data = [
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "9", high: "12", low: "7", close: "9" },
    { open: "9", high: "11", low: "8", close: "9" },
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "9", high: "13", low: "6", close: "9" },
    { open: "9", high: "10", low: "8", close: "9" }
  ];
  const result = calculateLiquiditySweeps({ candles: data, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.events.length, 2);
  assert.deepEqual(result.events.map(event => event.liquiditySide), ["buy-side", "sell-side"]);
  assert.equal(result.series[4].liquiditySweep, null);
  assert.equal(result.series[4].liquiditySweeps.length, 2);
});

test("Liquidity Sweeps output is deterministic, immutable and respects precision", () => {
  const input = candles.map(candle => ({ ...candle }));
  input[4].high = "12.6";
  input[4].close = "11.4";
  const before = JSON.stringify(input);
  const result = calculateLiquiditySweeps({ candles: input, swingLeftBars: 1, swingRightBars: 1, precision: 0 });
  assert.equal(result.events[0].extreme, "13");
  assert.equal(result.events[0].sweepDistance, "1");
  assert.deepEqual(calculateLiquiditySweeps({ candles: input, swingLeftBars: 1, swingRightBars: 1, precision: 0 }), result);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.events), true);
  assert.equal(Object.isFrozen(result.events[0]), true);
});

test("Liquidity Sweeps rejects malformed input, windows, sparse data and invalid OHLC", () => {
  assert.throws(() => calculateLiquiditySweeps(null), { code: "INVALID_LIQUIDITY_SWEEP_INPUT" });
  assert.throws(() => calculateLiquiditySweeps({ candles, extra: true }), { code: "UNEXPECTED_LIQUIDITY_SWEEP_FIELD" });
  assert.throws(() => calculateLiquiditySweeps({ candles, swingLeftBars: 0 }), { code: "INVALID_LIQUIDITY_SWEEP_WINDOW" });
  assert.throws(() => calculateLiquiditySweeps({ candles, swingRightBars: 51 }), { code: "INVALID_LIQUIDITY_SWEEP_WINDOW" });
  assert.throws(() => calculateLiquiditySweeps({ candles: candles.slice(0, 2), swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_LIQUIDITY_SWEEP_SERIES" });
  assert.throws(() => calculateLiquiditySweeps({ candles: new Array(5), swingLeftBars: 2, swingRightBars: 2 }), { code: "INVALID_LIQUIDITY_SWEEP_SERIES" });
  assert.throws(() => calculateLiquiditySweeps({ candles: [{ ...candles[0], low: "11" }, ...candles.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_LIQUIDITY_SWEEP_OHLC" });
  assert.throws(() => calculateLiquiditySweeps({ candles: [{ ...candles[0], close: "0" }, ...candles.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_LIQUIDITY_SWEEP_PRICE" });
  assert.throws(() => calculateLiquiditySweeps({ candles, precision: 13 }), { code: "INVALID_PRECISION" });
});
