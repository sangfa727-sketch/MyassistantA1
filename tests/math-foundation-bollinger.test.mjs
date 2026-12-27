import test from "node:test";
import assert from "node:assert/strict";
import { calculateBollingerBands } from "../lib/math-foundation/bollinger.mjs";

test("Bollinger Bands calculate population deviation, bands and %B", () => {
  const result = calculateBollingerBands({ closes: ["1", "2", "3"], period: 3, precision: 4 });
  assert.equal(result.middle, "2");
  assert.equal(result.standardDeviation, "0.8165");
  assert.equal(result.upper, "3.633");
  assert.equal(result.lower, "0.367");
  assert.equal(result.percentB, "0.8062");
  assert.equal(result.volatilityState, "insufficient-baseline");
  const zeroPrecision = calculateBollingerBands({ closes: ["1", "2", "3"], period: 3, precision: 0 });
  assert.equal(zeroPrecision.upper, "4");
  assert.equal(zeroPrecision.lower, "0");
});

test("Bollinger bands return immutable rolling series and identify a volatility squeeze", () => {
  const closes = ["100", "90", "110", "100", "100", "100", "100", "100"];
  const result = calculateBollingerBands({ closes, period: 3, squeezeLookback: 3, precision: 4 });
  assert.equal(result.series.length, 6);
  assert.equal(Object.isFrozen(result.series), true);
  assert.equal(Object.isFrozen(result.series[0]), true);
  assert.equal(result.volatilityState, "squeeze");
});

test("Bollinger bands handle constant and negative-price series without division errors", () => {
  const flat = calculateBollingerBands({ closes: ["5", "5", "5"], period: 3 });
  assert.equal(flat.standardDeviation, "0");
  assert.equal(flat.upper, "5");
  assert.equal(flat.lower, "5");
  const negative = calculateBollingerBands({ closes: ["-3", "-2", "-1"], period: 3 });
  assert.equal(negative.middle, "-2");
  assert.equal(negative.bandwidthPercent, "163.29931619");
});

test("Bollinger bands reject malformed, sparse, overlong and unsafe-precision input", () => {
  assert.throws(() => calculateBollingerBands({ closes: ["1"], period: 2 }), { code: "INVALID_BOLLINGER_SERIES" });
  assert.throws(() => calculateBollingerBands({ closes: Object.assign(new Array(3), { 0: "1", 2: "3" }), period: 3 }), { code: "INVALID_BOLLINGER_SERIES" });
  assert.throws(() => calculateBollingerBands({ closes: ["1", "2"], period: 2, extra: true }), { code: "UNEXPECTED_BOLLINGER_FIELD" });
  assert.throws(() => calculateBollingerBands({ closes: ["1", "2"], period: 2, precision: 13 }), { code: "INVALID_PRECISION" });
  assert.throws(() => calculateBollingerBands({ closes: ["1.1234567890123", "2", "3"], period: 3 }), { code: "INVALID_BOLLINGER_PRICE_SCALE" });
  assert.throws(() => calculateBollingerBands({ closes: ["1", "2"], period: 2, multiplier: "0" }), { code: "INVALID_BOLLINGER_MULTIPLIER" });
  assert.throws(() => calculateBollingerBands({ closes: ["1", "2"], period: 2, multiplier: "1.0000001" }), { code: "INVALID_BOLLINGER_OPTION_SCALE" });
  assert.throws(() => calculateBollingerBands({ closes: ["1", "2"], period: 2, squeezeThreshold: "0.8000001" }), { code: "INVALID_BOLLINGER_OPTION_SCALE" });
});


test("Bollinger rejects hostile top-level getters without executing them", () => {
  let executed = false;
  const input = { closes: ["1", "2", "3"], period: 3 };
  Object.defineProperty(input, "closes", { enumerable: true, get() { executed = true; return ["1", "2", "3"]; } });
  assert.throws(() => calculateBollingerBands(input), { code: "INVALID_BOLLINGER_INPUT" });
  assert.equal(executed, false);
});

test("Bollinger rejects symbol and hidden properties on the input envelope", () => {
  const symbolInput = { closes: ["1", "2", "3"], period: 3 };
  Object.defineProperty(symbolInput, Symbol("hidden"), { value: true });
  assert.throws(() => calculateBollingerBands(symbolInput), { code: "INVALID_BOLLINGER_INPUT" });

  const hiddenInput = { closes: ["1", "2", "3"], period: 3 };
  Object.defineProperty(hiddenInput, "hidden", { value: true });
  assert.throws(() => calculateBollingerBands(hiddenInput), { code: "INVALID_BOLLINGER_INPUT" });
});

test("Bollinger rejects closing-price array accessors, custom properties and symbols", () => {
  let executed = false;
  const accessor = ["1", "2", "3"];
  Object.defineProperty(accessor, "0", { enumerable: true, get() { executed = true; return "1"; } });
  assert.throws(() => calculateBollingerBands({ closes: accessor, period: 3 }), { code: "INVALID_BOLLINGER_SERIES" });
  assert.equal(executed, false);

  const custom = ["1", "2", "3"];
  custom.extra = true;
  assert.throws(() => calculateBollingerBands({ closes: custom, period: 3 }), { code: "INVALID_BOLLINGER_SERIES" });

  const symbol = ["1", "2", "3"];
  Object.defineProperty(symbol, Symbol("hidden"), { value: true });
  assert.throws(() => calculateBollingerBands({ closes: symbol, period: 3 }), { code: "INVALID_BOLLINGER_SERIES" });
});
