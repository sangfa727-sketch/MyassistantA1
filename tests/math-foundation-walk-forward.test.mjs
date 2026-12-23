import test from "node:test";
import assert from "node:assert/strict";
import { evaluateWalkForwardStrategy, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const sample = { folds: [
  { inSampleReturnsR: [1, -0.5, 1, 0.5], outOfSampleReturnsR: [0.5, -0.25, 0.5] },
  { inSampleReturnsR: [1.5, -0.5, 0.5], outOfSampleReturnsR: [-0.5, 0.25, -0.25] }
] };

test("walk-forward reports aggregate and per-fold OOS stability", () => {
  const result = evaluateWalkForwardStrategy(sample);
  assert.equal(MATH_FOUNDATION_VERSION, "1.15.0");
  assert.equal(result.foldCount, 2);
  assert.equal(result.inSample.tradeCount, 7);
  assert.equal(result.outOfSample.tradeCount, 6);
  assert.equal(result.outOfSample.positiveFoldCount, 1);
  assert.equal(result.outOfSample.positiveFoldRatePercent, 50);
  assert.equal(result.folds.length, 2);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.folds[0].outOfSample));
});

test("walk-forward is deterministic and does not mutate input", () => {
  const input = structuredClone(sample);
  const first = evaluateWalkForwardStrategy(input);
  assert.deepEqual(evaluateWalkForwardStrategy(input), first);
  assert.deepEqual(input, sample);
});

test("walk-forward rejects invalid fold counts, sparse data, and unknown fields", () => {
  assert.throws(() => evaluateWalkForwardStrategy({ folds: [sample.folds[0]] }), { code: "INVALID_WALK_FORWARD_FOLDS" });\n  const sparseFolds = [sample.folds[0], , sample.folds[1]];\n  assert.throws(() => evaluateWalkForwardStrategy({ folds: sparseFolds }), { code: "INVALID_WALK_FORWARD_FOLDS" });
  assert.throws(() => evaluateWalkForwardStrategy({ ...sample, unexpected: true }), { code: "UNEXPECTED_WALK_FORWARD_FIELD" });
  const sparse = [1, , 2];
  assert.throws(() => evaluateWalkForwardStrategy({ folds: [{ inSampleReturnsR: [1], outOfSampleReturnsR: sparse }, sample.folds[1]] }), { code: "INVALID_WALK_FORWARD_SERIES" });
});

test("walk-forward rejects non-finite R outcomes and accepts a full -1R loss", () => {
  assert.throws(() => evaluateWalkForwardStrategy({ folds: [{ inSampleReturnsR: [1], outOfSampleReturnsR: [NaN] }, sample.folds[1]] }), { code: "INVALID_WALK_FORWARD_VALUE" });
  const result = evaluateWalkForwardStrategy({ folds: [{ inSampleReturnsR: [1], outOfSampleReturnsR: [-1] }, sample.folds[1]] });
  assert.equal(result.folds[0].outOfSample.grossLossR, 1);
});

test("walk-forward enforces minimum OOS sample size and precision bounds", () => {
  assert.throws(() => evaluateWalkForwardStrategy({ ...sample, minimumOutOfSampleTrades: 4 }), { code: "INSUFFICIENT_OUT_OF_SAMPLE_TRADES" });
  assert.throws(() => evaluateWalkForwardStrategy({ ...sample, precision: 9 }), { code: "INVALID_PRECISION" });
});
