import test from "node:test";
import assert from "node:assert/strict";
import { calculateMarketStructure, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const sample = [
  { high: "10", low: "8", close: "9", open: "9" },
  { high: "11", low: "7", close: "8", open: "9" },
  { high: "12", low: "9", close: "10", open: "10" },
  { high: "10", low: "8", close: "9", open: "9" },
  { high: "9", low: "6", close: "6.5", open: "8" },
  { high: "11", low: "7", close: "10", open: "8" },
  { high: "14", low: "9", close: "13", open: "10" }
];

test("Market Structure confirms delayed swings and classifies BOS then CHoCH", () => {
  const result = calculateMarketStructure({ candles: sample, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(MATH_FOUNDATION_VERSION, "1.32.0");
  assert.equal(result.version, "1.29.0");
  assert.equal(result.indicator, "Market Structure");
  assert.deepEqual(result.swingLows.map(x => [x.index, x.confirmedAt, x.price]), [[1, 2, "7"], [4, 5, "6"]]);
  assert.deepEqual(result.swingHighs.map(x => [x.index, x.confirmedAt, x.price]), [[2, 3, "12"]]);
  assert.deepEqual(result.events.map(x => [x.index, x.type, x.direction]), [[4, "BOS", "bearish"], [6, "CHoCH", "bullish"]]);
  assert.equal(result.trend, "bullish");
  assert.deepEqual(result.summary, { swingHighCount: 1, swingLowCount: 2, bosCount: 1, chochCount: 1 });
});

test("Market Structure does not use an unconfirmed pivot or its confirmation candle as a break", () => {
  const candles = [
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "10", high: "12", low: "9", close: "11" },
    { open: "10", high: "11", low: "8", close: "10" },
    { open: "11", high: "13", low: "9", close: "12" }
  ];
  const result = calculateMarketStructure({ candles, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.swingHighs[0].index, 1);
  assert.equal(result.swingHighs[0].confirmedAt, 2);
  assert.equal(result.events.length, 0);
});

test("Market Structure uses configurable windows and ignores tied swing plateaus", () => {
  const flat = Array.from({ length: 7 }, () => ({ open: "9", high: "10", low: "8", close: "9" }));
  const result = calculateMarketStructure({ candles: flat, swingLeftBars: 2, swingRightBars: 2 });
  assert.equal(result.swingHighs.length, 0);
  assert.equal(result.swingLows.length, 0);
  assert.equal(result.trend, "neutral");
});

test("Market Structure output is deterministic, immutable and does not mutate input", () => {
  const input = structuredClone(sample);
  const before = JSON.stringify(input);
  const first = calculateMarketStructure({ candles: input, swingLeftBars: 1, swingRightBars: 1 });
  assert.deepEqual(calculateMarketStructure({ candles: input, swingLeftBars: 1, swingRightBars: 1 }), first);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.events), true);
  assert.equal(Object.isFrozen(first.events[0]), true);
  assert.equal(Object.isFrozen(first.series[0]), true);
});

test("Market Structure rejects invalid windows, sparse candles, malformed OHLC and unknown fields", () => {
  assert.throws(() => calculateMarketStructure(null), { code: "INVALID_MARKET_STRUCTURE_INPUT" });
  assert.throws(() => calculateMarketStructure({ candles: sample, extra: true }), { code: "UNEXPECTED_MARKET_STRUCTURE_FIELD" });
  assert.throws(() => calculateMarketStructure({ candles: sample, swingLeftBars: 0 }), { code: "INVALID_MARKET_STRUCTURE_WINDOW" });
  assert.throws(() => calculateMarketStructure({ candles: sample, swingRightBars: 51 }), { code: "INVALID_MARKET_STRUCTURE_WINDOW" });
  assert.throws(() => calculateMarketStructure({ candles: sample.slice(0, 2), swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_SERIES" });
  assert.throws(() => calculateMarketStructure({ candles: new Array(5), swingLeftBars: 2, swingRightBars: 2 }), { code: "INVALID_MARKET_STRUCTURE_SERIES" });
  assert.throws(() => calculateMarketStructure({ candles: [{ high: "5", low: "6", close: "5", open: "5" }, ...sample.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_OHLC" });
  assert.throws(() => calculateMarketStructure({ candles: [{ high: "5", low: "1", close: "0", open: "2" }, ...sample.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_PRICE" });
  assert.throws(() => calculateMarketStructure({ candles: [{ high: "5.1234567890123", low: "1", close: "2", open: "2" }, ...sample.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_PRICE" });
  assert.throws(() => calculateMarketStructure({ candles: sample, precision: 13 }), { code: "INVALID_PRECISION" });
  assert.throws(() => calculateMarketStructure({ candles: [{ ...sample[0], timestamp: -1 }, ...sample.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_TIMESTAMP" });
  assert.throws(() => calculateMarketStructure({ candles: [new Date(), ...sample.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_INPUT" });
});

test("Market Structure ignores wick-only breaches and uses close confirmation", () => {
  const candles = [
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "9", high: "12", low: "8", close: "9" },
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "9", high: "11", low: "7", close: "9" },
    { open: "9", high: "10", low: "8", close: "9" }
  ];
  const result = calculateMarketStructure({ candles, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.events.length, 0);
  assert.equal(result.trend, "neutral");
});

test("Market Structure applies requested precision only to displayed output", () => {
  const candles = sample.map(candle => ({ ...candle }));
  candles[1].low = "7.4";
  candles[4].low = "6.4";
  const result = calculateMarketStructure({ candles, swingLeftBars: 1, swingRightBars: 1, precision: 0 });
  assert.equal(result.precision, 0);
  assert.equal(result.swingLows[0].price, "7");
  assert.equal(result.events[0].level, "7");
  assert.equal(result.events[0].close, "7");
});
