import test from "node:test";
import assert from "node:assert/strict";
import { calculateSupertrend } from "../lib/math-foundation/supertrend.mjs";

const candles = [
  { high: "10", low: "8", close: "9", timestamp: 1 },
  { high: "12", low: "9", close: "11", timestamp: 2 },
  { high: "13", low: "10", close: "12", timestamp: 3 },
  { high: "14", low: "11", close: "13", timestamp: 4 },
  { high: "15", low: "12", close: "14", timestamp: 5 }
];

test("Supertrend calculates Wilder ATR and recursive bands", () => {
  const result = calculateSupertrend({ candles, period: 2, multiplier: "1", precision: 4 });
  assert.equal(result.indicator, "Supertrend");
  assert.equal(result.period, 2);
  assert.equal(result.multiplier, "1");
  assert.equal(result.series.length, 4);
  assert.equal(result.series[0].atr, "2.5");
  assert.equal(result.series[1].atr, "2.75");
  assert.equal(result.direction, "bullish");
  assert.equal(result.series[0].flip, "no-flip");
});

test("Supertrend starts bearish when the seed close is below its midpoint", () => {
  const result = calculateSupertrend({
    candles: [
      { high: "12", low: "8", close: "11" },
      { high: "7", low: "3", close: "4" }
    ],
    period: 1,
    multiplier: "1"
  });
  assert.equal(result.series[0].direction, "bullish");
  assert.equal(result.series[1].direction, "bearish");
  assert.equal(result.series[1].flip, "bearish-flip");
});

test("Supertrend confirms bullish flip only after close crosses the prior upper band", () => {
  const result = calculateSupertrend({
    candles: [
      { high: "12", low: "8", close: "9" },
      { high: "11", low: "7", close: "8" },
      { high: "16", low: "12", close: "15" }
    ],
    period: 1,
    multiplier: "1"
  });
  assert.equal(result.series[1].direction, "bearish");
  assert.equal(result.series[2].direction, "bullish");
  assert.equal(result.series[2].flip, "bullish-flip");
});

test("Supertrend is deterministic and deeply immutable", () => {
  const first = calculateSupertrend({ candles, period: 2 });
  const second = calculateSupertrend({ candles, period: 2 });
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.series), true);
  assert.equal(Object.isFrozen(first.series[0]), true);
});

test("Supertrend validates input shape, unknown fields, period and multiplier", () => {
  assert.throws(() => calculateSupertrend(null), { code: "INVALID_SUPERTREND_INPUT" });
  assert.throws(() => calculateSupertrend({ candles, extra: true }), { code: "UNEXPECTED_SUPERTREND_FIELD" });
  assert.throws(() => calculateSupertrend({ candles, period: 0 }), { code: "INVALID_SUPERTREND_PERIOD" });
  assert.throws(() => calculateSupertrend({ candles, multiplier: "0" }), { code: "INVALID_SUPERTREND_MULTIPLIER" });
  assert.throws(() => calculateSupertrend({ candles, multiplier: "101" }), { code: "INVALID_SUPERTREND_MULTIPLIER" });
  assert.throws(() => calculateSupertrend({ candles, precision: 27 }), { code: "INVALID_SUPERTREND_PRECISION" });
});

test("Supertrend rejects invalid OHLC, timestamps, sparse arrays and unknown candle fields", () => {
  assert.throws(() => calculateSupertrend({ candles: [{ high: "8", low: "10", close: "9" }], period: 1 }), { code: "INVALID_SUPERTREND_OHLC" });
  assert.throws(() => calculateSupertrend({ candles: [{ high: "10", low: "8", close: "9", timestamp: -1 }], period: 1 }), { code: "INVALID_SUPERTREND_TIMESTAMP" });
  assert.throws(() => calculateSupertrend({ candles: [{ high: "10", low: "8", close: "9", volume: "1" }], period: 1 }), { code: "UNEXPECTED_SUPERTREND_FIELD" });
  const sparse = new Array(2);
  sparse[1] = candles[1];
  assert.throws(() => calculateSupertrend({ candles: sparse, period: 1 }), { code: "INVALID_SUPERTREND_CANDLES" });
  assert.throws(() => calculateSupertrend({ candles: [{ high: "10", low: "0", close: "9" }], period: 1 }), { code: "INVALID_SUPERTREND_OHLC" });
});

test("Supertrend reports no premature values when history is shorter than its period", () => {
  assert.throws(() => calculateSupertrend({ candles: candles.slice(0, 1), period: 2 }), { code: "INVALID_SUPERTREND_CANDLES" });
});


test("Supertrend rejects hostile top-level and candle data properties without invoking getters", () => {
  let invoked = false;
  const topLevelGetter = {};
  Object.defineProperty(topLevelGetter, "candles", { enumerable: true, get() { invoked = true; return candles; } });
  assert.throws(() => calculateSupertrend(topLevelGetter), e => e.code === "INVALID_SUPERTREND_INPUT");
  assert.equal(invoked, false);

  const topLevelSymbol = { candles };
  Object.defineProperty(topLevelSymbol, Symbol("hidden"), { value: true });
  assert.throws(() => calculateSupertrend(topLevelSymbol), e => e.code === "INVALID_SUPERTREND_INPUT");

  const hiddenTopLevel = { candles };
  Object.defineProperty(hiddenTopLevel, "period", { value: 2, enumerable: false });
  assert.throws(() => calculateSupertrend(hiddenTopLevel), e => e.code === "INVALID_SUPERTREND_INPUT");

  const candleGetter = {};
  Object.defineProperties(candleGetter, {
    high: { enumerable: true, value: "10" },
    low: { enumerable: true, value: "8" },
    close: { enumerable: true, get() { invoked = true; return "9"; } }
  });
  assert.throws(() => calculateSupertrend({ candles: [candleGetter], period: 1 }), e => e.code === "INVALID_SUPERTREND_INPUT");
  assert.equal(invoked, false);

  const candleSymbol = { high: "10", low: "8", close: "9" };
  candleSymbol[Symbol("extra")] = true;
  assert.throws(() => calculateSupertrend({ candles: [candleSymbol], period: 1 }), e => e.code === "INVALID_SUPERTREND_INPUT");

  const hiddenCandle = { high: "10", low: "8", close: "9" };
  Object.defineProperty(hiddenCandle, "timestamp", { value: 1, enumerable: false });
  assert.throws(() => calculateSupertrend({ candles: [hiddenCandle], period: 1 }), e => e.code === "INVALID_SUPERTREND_INPUT");
});

test("Supertrend rejects accessor, custom-property and symbol candle arrays", () => {
  let invoked = false;
  const accessorArray = new Array(1);
  Object.defineProperty(accessorArray, "0", { enumerable: true, get() { invoked = true; return candles[0]; } });
  assert.throws(() => calculateSupertrend({ candles: accessorArray, period: 1 }), e => e.code === "INVALID_SUPERTREND_CANDLES");
  assert.equal(invoked, false);

  const customArray = [candles[0]];
  customArray.extra = true;
  assert.throws(() => calculateSupertrend({ candles: customArray, period: 1 }), e => e.code === "INVALID_SUPERTREND_CANDLES");

  const symbolArray = [candles[0]];
  symbolArray[Symbol("extra")] = true;
  assert.throws(() => calculateSupertrend({ candles: symbolArray, period: 1 }), e => e.code === "INVALID_SUPERTREND_CANDLES");

  const subclassArray = new (class extends Array {})(candles[0]);
  assert.throws(() => calculateSupertrend({ candles: subclassArray, period: 1 }), e => e.code === "INVALID_SUPERTREND_CANDLES");
});
