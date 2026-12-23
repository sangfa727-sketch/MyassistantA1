import test from "node:test";
import assert from "node:assert/strict";
import { calculatePivotPoints, PIVOT_POINT_METHODS, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const ohlc = { high: "110", low: "90", close: "100", open: "95" };

test("Pivot Points exports all five conventional calculation methods", () => {
  assert.deepEqual(PIVOT_POINT_METHODS, ["classic", "fibonacci", "woodie", "camarilla", "demark"]);
  assert.equal(MATH_FOUNDATION_VERSION, "1.29.0");
});

test("Classic pivots calculate central pivot and three support/resistance levels", () => {
  const result = calculatePivotPoints(ohlc);
  assert.equal(result.method, "classic");
  assert.equal(result.pivot, "100");
  assert.deepEqual(result.supports, { S1: "90", S2: "80", S3: "70" });
  assert.deepEqual(result.resistances, { R1: "110", R2: "120", R3: "130" });
  assert.equal(result.position, "at-pivot");
  assert.deepEqual(result.nearestSupport, { name: "P", price: "100", distance: "0" });
  assert.deepEqual(result.nearestResistance, { name: "P", price: "100", distance: "0" });
});

test("Fibonacci pivots apply 38.2%, 61.8% and 100% of the prior range", () => {
  const result = calculatePivotPoints({ ...ohlc, method: "fibonacci", precision: 3 });
  assert.equal(result.pivot, "100");
  assert.deepEqual(result.supports, { S1: "92.36", S2: "87.64", S3: "80" });
  assert.deepEqual(result.resistances, { R1: "107.64", R2: "112.36", R3: "120" });
});

test("Woodie pivots give the close double weight in the central pivot", () => {
  const result = calculatePivotPoints({ ...ohlc, close: "105", method: "woodie" });
  assert.equal(result.pivot, "102.5");
  assert.equal(result.supports.S1, "95");
  assert.equal(result.resistances.R1, "115");
});

test("Camarilla pivots calculate four inner support and resistance levels", () => {
  const result = calculatePivotPoints({ ...ohlc, method: "camarilla", precision: 4 });
  assert.equal(result.pivot, "100");
  assert.deepEqual(result.supports, { S1: "98.1667", S2: "96.3333", S3: "94.5", S4: "89" });
  assert.deepEqual(result.resistances, { R1: "101.8333", R2: "103.6667", R3: "105.5", R4: "111" });
});

test("DeMark pivots require open and use the correct X formula for candle direction", () => {
  const bullish = calculatePivotPoints({ ...ohlc, method: "demark" });
  assert.equal(bullish.pivot, "102.5");
  assert.equal(bullish.resistances.R1, "115");
  assert.equal(bullish.supports.S1, "95");
  const bearish = calculatePivotPoints({ ...ohlc, open: "105", method: "demark" });
  assert.equal(bearish.pivot, "97.5");
  assert.equal(bearish.resistances.R1, "105");
  assert.equal(bearish.supports.S1, "85");
  const neutral = calculatePivotPoints({ ...ohlc, open: "100", method: "demark" });
  assert.equal(neutral.pivot, "100");
});

test("Pivot analysis finds nearest levels and classifies close relative to pivot", () => {
  const result = calculatePivotPoints({ high: "110", low: "90", close: "108", method: "classic" });
  assert.equal(result.position, "above-pivot");
  assert.deepEqual(result.nearestSupport, { name: "P", price: "102.66666667", distance: "5.33333333" });
  assert.deepEqual(result.nearestResistance, { name: "R1", price: "115.33333333", distance: "7.33333333" });
  const below = calculatePivotPoints({ high: "110", low: "90", close: "92", method: "classic" });
  assert.equal(below.position, "below-pivot");
  assert.equal(below.nearestSupport.name, "S1");
  assert.equal(below.nearestResistance.name, "P");
});

test("Pivot output is deterministic and immutable", () => {
  const first = calculatePivotPoints(ohlc);
  const second = calculatePivotPoints(ohlc);
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.supports), true);
  assert.equal(Object.isFrozen(first.resistances), true);
  assert.equal(Object.isFrozen(first.trace), true);
});

test("Pivot validation rejects unknown fields, invalid methods, missing DeMark open and invalid precision", () => {
  assert.throws(() => calculatePivotPoints({ ...ohlc, extra: true }), e => e.code === "UNEXPECTED_PIVOT_FIELD");
  assert.throws(() => calculatePivotPoints({ ...ohlc, method: "unknown" }), e => e.code === "INVALID_PIVOT_METHOD");
  assert.throws(() => calculatePivotPoints({ high: "110", low: "90", close: "100", method: "demark" }), e => e.code === "MISSING_PIVOT_OPEN");
  assert.throws(() => calculatePivotPoints({ ...ohlc, precision: 13 }), e => e.code === "INVALID_PRECISION");
  assert.throws(() => calculatePivotPoints(null), e => e.code === "INVALID_PIVOT_INPUT");
});

test("Pivot validation rejects malformed OHLC, non-positive prices and excessive price scale", () => {
  assert.throws(() => calculatePivotPoints({ high: "90", low: "110", close: "100" }), e => e.code === "INVALID_PIVOT_OHLC");
  assert.throws(() => calculatePivotPoints({ high: "110", low: "90", close: "111" }), e => e.code === "INVALID_PIVOT_OHLC");
  assert.throws(() => calculatePivotPoints({ high: "110", low: "90", close: "100", open: "89" }), e => e.code === "INVALID_PIVOT_OHLC");
  assert.throws(() => calculatePivotPoints({ high: "0", low: "0", close: "0" }), e => e.code === "INVALID_PIVOT_PRICE");
  assert.throws(() => calculatePivotPoints({ high: "110.1234567", low: "90", close: "100" }), e => e.code === "INVALID_PIVOT_PRICE_SCALE");
});

test("Pivot calculations preserve level comparisons before display rounding", () => {
  const result = calculatePivotPoints({ high: "1.000003", low: "1", close: "1.000002", precision: 0 });
  assert.equal(result.pivot, "1");
  assert.equal(result.position, "above-pivot");
});
