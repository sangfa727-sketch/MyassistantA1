import test from "node:test";
import assert from "node:assert/strict";
import { calculateMACD, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const trend = Array.from({ length: 8 }, (_, i) => String(10 + i));

test("MACD uses SMA-seeded EMAs and emits the first value after slow plus signal periods", () => {
  const result = calculateMACD({ closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2, precision: 6 });
  assert.equal(MATH_FOUNDATION_VERSION, "1.57.0");
  assert.equal(result.indicator, "MACD");
  assert.equal(result.series[0].index, 3);
  assert.equal(result.series.length, 5);
  assert.equal(result.momentum, "neutral");
  assert.equal(result.zeroLine, "above-zero");
  assert.equal(result.crossover, "no-crossover");
  assert.equal(result.value, "0.5");
  assert.equal(result.histogram, "0");
});

test("MACD reports insufficient crossover history when only one signal observation exists", () => {
  const result = calculateMACD({ closes: ["1", "2", "3", "4"], fastPeriod: 1, slowPeriod: 2, signalPeriod: 3 });
  assert.equal(result.series.length, 1);
  assert.equal(result.crossover, "insufficient-history");
});

test("MACD is deterministic and returns immutable output", () => {
  const first = calculateMACD({ closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 });
  const second = calculateMACD({ closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 });
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.series), true);
  assert.equal(Object.isFrozen(first.series[0]), true);
});

test("MACD identifies bearish momentum and crossover transitions", () => {
  const closes = ["100", "99", "97", "94", "90", "85", "79", "72", "64", "55", "45", "34"];
  const result = calculateMACD({ closes, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 });
  assert.equal(result.momentum, "bearish");
  assert.equal(result.zeroLine, "below-zero");
  assert.equal(result.crossover, "no-crossover");
});


test("MACD identifies bullish and bearish signal-line crossovers", () => {
  const bullish = [100, 98, 95, 91, 86, 80, 73, 65, 56, 46, 35, 23, 12, 10].map(String);
  const bearish = [10, 12, 16, 22, 30, 40, 52, 66, 82, 100, 98].map(String);
  assert.equal(calculateMACD({ closes: bullish, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 }).crossover, "bullish-crossover");
  assert.equal(calculateMACD({ closes: bearish, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 }).crossover, "bearish-crossover");
  const tinyBullish = bullish.map(value => (Number(value) / 1_000_000).toFixed(6));
  const rounded = calculateMACD({ closes: tinyBullish, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2, precision: 0 });
  assert.equal(rounded.value, "0");
  assert.equal(rounded.signal, "0");
  assert.equal(rounded.crossover, "bullish-crossover");
});

test("MACD validates period ordering, bounds, sparse series and precision", () => {
  assert.throws(() => calculateMACD({ closes: trend, fastPeriod: 3, slowPeriod: 3, signalPeriod: 2 }), e => e.code === "INVALID_MACD_PERIOD_ORDER");
  assert.throws(() => calculateMACD({ closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 7 }), e => e.code === "INVALID_MACD_SERIES");
  const sparse = new Array(4);
  assert.throws(() => calculateMACD({ closes: sparse, fastPeriod: 1, slowPeriod: 2, signalPeriod: 3 }), e => e.code === "INVALID_MACD_SERIES");
  assert.throws(() => calculateMACD({ closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2, precision: 13 }), e => e.code === "INVALID_PRECISION");
  assert.throws(() => calculateMACD({ closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2, extra: true }), e => e.code === "UNEXPECTED_MACD_FIELD");
});

test("MACD rejects non-positive and excessive-scale close prices", () => {
  assert.throws(() => calculateMACD({ closes: ["1", "0", "2", "3"], fastPeriod: 1, slowPeriod: 2, signalPeriod: 2 }), e => e.code === "INVALID_MACD_PRICE");
  assert.throws(() => calculateMACD({ closes: ["1.1234567", "2", "3", "4"], fastPeriod: 1, slowPeriod: 2, signalPeriod: 2 }), e => e.code === "INVALID_MACD_PRICE_SCALE");
});


test("MACD rejects hostile top-level getters without executing them", () => {
  let executed = false;
  const input = { closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 };
  Object.defineProperty(input, "closes", { enumerable: true, get() { executed = true; return trend; } });
  assert.throws(() => calculateMACD(input), { code: "INVALID_MACD_INPUT" });
  assert.equal(executed, false);
});

test("MACD rejects symbol and hidden properties on the input envelope", () => {
  const symbolInput = { closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 };
  Object.defineProperty(symbolInput, Symbol("hidden"), { value: true });
  assert.throws(() => calculateMACD(symbolInput), { code: "INVALID_MACD_INPUT" });

  const hiddenInput = { closes: trend, fastPeriod: 2, slowPeriod: 3, signalPeriod: 2 };
  Object.defineProperty(hiddenInput, "hidden", { value: true });
  assert.throws(() => calculateMACD(hiddenInput), { code: "INVALID_MACD_INPUT" });
});

test("MACD rejects closing-price array accessors without executing them", () => {
  let executed = false;
  const accessor = ["1", "2", "3", "4"];
  Object.defineProperty(accessor, "0", { enumerable: true, get() { executed = true; return "1"; } });
  assert.throws(() => calculateMACD({ closes: accessor, fastPeriod: 1, slowPeriod: 2, signalPeriod: 2 }), { code: "INVALID_MACD_SERIES" });
  assert.equal(executed, false);
});

test("MACD rejects custom and symbol properties on closing-price arrays", () => {
  const custom = ["1", "2", "3", "4"];
  custom.extra = true;
  assert.throws(() => calculateMACD({ closes: custom, fastPeriod: 1, slowPeriod: 2, signalPeriod: 2 }), { code: "INVALID_MACD_SERIES" });

  const symbol = ["1", "2", "3", "4"];
  Object.defineProperty(symbol, Symbol("hidden"), { value: true });
  assert.throws(() => calculateMACD({ closes: symbol, fastPeriod: 1, slowPeriod: 2, signalPeriod: 2 }), { code: "INVALID_MACD_SERIES" });
});
