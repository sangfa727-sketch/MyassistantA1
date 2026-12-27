import test from "node:test";
import assert from "node:assert/strict";
import { calculateDonchianChannel, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const candles = [
  { high: "10", low: "8", close: "9" },
  { high: "12", low: "9", close: "11" },
  { high: "11", low: "7", close: "10" },
  { high: "13", low: "9", close: "12" },
  { high: "14", low: "10", close: "13" },
  { high: "16", low: "11", close: "15" },
  { high: "15", low: "10", close: "12" }
];

test("Donchian calculates rolling channel and compares breakout with prior completed range", () => {
  const result = calculateDonchianChannel({ candles, period: 3, precision: 4 });
  assert.equal(MATH_FOUNDATION_VERSION, "1.57.0");
  assert.equal(result.indicator, "Donchian Channel");
  assert.equal(result.upper, "16");
  assert.equal(result.lower, "10");
  assert.equal(result.middle, "13");
  assert.equal(result.priorUpper, "16");
  assert.equal(result.priorLower, "9");
  assert.equal(result.breakout, "no-breakout");
  assert.equal(result.series[0].breakout, "insufficient-history");
});

test("Donchian detects bullish and bearish close breakouts against previous channel", () => {
  const bullish = calculateDonchianChannel({ candles: [
    { high: "10", low: "8", close: "9" },
    { high: "11", low: "9", close: "10" },
    { high: "10", low: "7", close: "9" },
    { high: "13", low: "9", close: "12" }
  ], period: 3 });
  assert.equal(bullish.breakout, "bullish-breakout");

  const bearish = calculateDonchianChannel({ candles: [
    { high: "13", low: "10", close: "12" },
    { high: "12", low: "9", close: "10" },
    { high: "14", low: "11", close: "12" },
    { high: "12", low: "7", close: "8" }
  ], period: 3 });
  assert.equal(bearish.breakout, "bearish-breakout");
});

test("Donchian defaults to 20 periods and reports insufficient breakout history", () => {
  const data = Array.from({ length: 20 }, (_, i) => ({ high: String(102 + i), low: String(98 + i), close: String(100 + i) }));
  const result = calculateDonchianChannel({ candles: data });
  assert.equal(result.period, 20);
  assert.equal(result.series.length, 1);
  assert.equal(result.breakout, "insufficient-history");
  assert.equal(result.priorUpper, null);
});

test("Donchian handles flat channels without division errors", () => {
  const data = Array.from({ length: 4 }, () => ({ high: "10", low: "10", close: "10" }));
  const result = calculateDonchianChannel({ candles: data, period: 2 });
  assert.equal(result.width, "0");
  assert.equal(result.widthPercent, "0");
  assert.equal(result.closeLocation, null);
  assert.equal(result.breakout, "no-breakout");
});

test("Donchian output is deterministic and immutable", () => {
  const a = calculateDonchianChannel({ candles, period: 3 });
  const b = calculateDonchianChannel({ candles, period: 3 });
  assert.deepEqual(a, b);
  assert.equal(Object.isFrozen(a), true);
  assert.equal(Object.isFrozen(a.series), true);
  assert.equal(Object.isFrozen(a.series[0]), true);
});

test("Donchian rejects invalid input, periods, OHLC, scale and sparse arrays", () => {
  assert.throws(() => calculateDonchianChannel(null), e => e.code === "INVALID_DONCHIAN_INPUT");
  assert.throws(() => calculateDonchianChannel({ candles, unknown: true }), e => e.code === "UNEXPECTED_DONCHIAN_FIELD");
  assert.throws(() => calculateDonchianChannel({ candles, period: 0 }), e => e.code === "INVALID_DONCHIAN_PERIOD");
  assert.throws(() => calculateDonchianChannel({ candles: candles.slice(0, 2), period: 3 }), e => e.code === "INVALID_DONCHIAN_SERIES");
  assert.throws(() => calculateDonchianChannel({ candles, precision: 13 }), e => e.code === "INVALID_PRECISION");
  assert.throws(() => calculateDonchianChannel({ candles: [{ high: "1", low: "2", close: "1" }], period: 1 }), e => e.code === "INVALID_DONCHIAN_OHLC");
  assert.throws(() => calculateDonchianChannel({ candles: [{ high: "1", low: "0", close: "1" }], period: 1 }), e => e.code === "INVALID_DONCHIAN_PRICE");
  assert.throws(() => calculateDonchianChannel({ candles: [{ high: "1.1234567890123", low: "1", close: "1" }], period: 1 }), e => e.code === "INVALID_DONCHIAN_PRICE_SCALE");
  assert.throws(() => calculateDonchianChannel({ candles: new Array(3), period: 3 }), e => e.code === "INVALID_DONCHIAN_SERIES");
});


test("Donchian rejects hostile top-level and candle data properties without invoking getters", () => {
  let invoked = false;
  const topLevelGetter = {};
  Object.defineProperty(topLevelGetter, "candles", { enumerable: true, get() { invoked = true; return candles; } });
  assert.throws(() => calculateDonchianChannel(topLevelGetter), e => e.code === "INVALID_DONCHIAN_INPUT");
  assert.equal(invoked, false);

  const topLevelSymbol = { candles };
  Object.defineProperty(topLevelSymbol, Symbol("hidden"), { value: true });
  assert.throws(() => calculateDonchianChannel(topLevelSymbol), e => e.code === "INVALID_DONCHIAN_INPUT");

  const hiddenTopLevel = { candles };
  Object.defineProperty(hiddenTopLevel, "period", { value: 3, enumerable: false });
  assert.throws(() => calculateDonchianChannel(hiddenTopLevel), e => e.code === "INVALID_DONCHIAN_INPUT");

  const candleGetter = {};
  Object.defineProperties(candleGetter, {
    high: { enumerable: true, value: "10" },
    low: { enumerable: true, value: "8" },
    close: { enumerable: true, get() { invoked = true; return "9"; } }
  });
  assert.throws(() => calculateDonchianChannel({ candles: [candleGetter], period: 1 }), e => e.code === "INVALID_DONCHIAN_INPUT");
  assert.equal(invoked, false);

  const candleSymbol = { high: "10", low: "8", close: "9" };
  candleSymbol[Symbol("extra")] = true;
  assert.throws(() => calculateDonchianChannel({ candles: [candleSymbol], period: 1 }), e => e.code === "INVALID_DONCHIAN_INPUT");

  const hiddenCandle = { high: "10", low: "8", close: "9" };
  Object.defineProperty(hiddenCandle, "timestamp", { value: 1, enumerable: false });
  assert.throws(() => calculateDonchianChannel({ candles: [hiddenCandle], period: 1 }), e => e.code === "INVALID_DONCHIAN_INPUT");
});

test("Donchian rejects accessor, custom-property and symbol candle arrays", () => {
  let invoked = false;
  const accessorArray = new Array(1);
  Object.defineProperty(accessorArray, "0", { enumerable: true, get() { invoked = true; return candles[0]; } });
  assert.throws(() => calculateDonchianChannel({ candles: accessorArray, period: 1 }), e => e.code === "INVALID_DONCHIAN_SERIES");
  assert.equal(invoked, false);

  const customArray = [candles[0]];
  customArray.extra = true;
  assert.throws(() => calculateDonchianChannel({ candles: customArray, period: 1 }), e => e.code === "INVALID_DONCHIAN_SERIES");

  const symbolArray = [candles[0]];
  symbolArray[Symbol("extra")] = true;
  assert.throws(() => calculateDonchianChannel({ candles: symbolArray, period: 1 }), e => e.code === "INVALID_DONCHIAN_SERIES");

  const subclassArray = new (class extends Array {}) (candles[0]);
  assert.throws(() => calculateDonchianChannel({ candles: subclassArray, period: 1 }), e => e.code === "INVALID_DONCHIAN_SERIES");
});
