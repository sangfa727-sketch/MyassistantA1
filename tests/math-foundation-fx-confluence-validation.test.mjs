import test from "node:test";
import assert from "node:assert/strict";
import { validateFxConfluenceWalkForward } from "../lib/math-foundation/fx-confluence-validation.mjs";

const pattern = [
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "10", high: "12", low: "9", close: "11" },
  { open: "10", high: "11", low: "9", close: "9.5" },
  { open: "10", high: "10.5", low: "9", close: "9.5" },
  { open: "11", high: "13", low: "10", close: "12.5" },
  { open: "12.5", high: "13", low: "12", close: "12.8" },
  { open: "12.8", high: "13.2", low: "12.4", close: "13" }
];
const candles = [
  ...pattern,
  { open: "13", high: "13.3", low: "12.8", close: "13.1" },
  { open: "13.1", high: "13.4", low: "12.9", close: "13.2" },
  { open: "13.2", high: "13.5", low: "13", close: "13.3" },
  ...Array.from({ length: 10 }, (_, i) => {
    const p = (133 + i) / 10;
    return { open: p.toFixed(1), high: (p + 0.2).toFixed(1), low: (p - 0.1).toFixed(1), close: (p + 0.1).toFixed(1) };
  })
];
const base = {
  candles, initialTrainingCandles: 10, testCandles: 5, stepCandles: 5,
  windowMode: "anchored", minimumInSampleTrades: 1, minimumOutOfSampleTrades: 1,
  baseOptions: { initialEquity: "10000", riskPercent: "1", precision: 6 },
  candidates: [
    { id: "tight-risk", stopLossDistance: "100", takeProfitDistance: "200", swingLeftBars: 1, swingRightBars: 1 },
    { id: "wide-risk", stopLossDistance: "200", takeProfitDistance: "200", swingLeftBars: 1, swingRightBars: 1 }
  ]
};

test("FX confluence walk-forward selects parameters in-sample before untouched OOS evaluation", () => {
  const result = validateFxConfluenceWalkForward(base);
  assert.equal(result.version, "1.34.0");
  assert.equal(result.method, "anchored-or-rolling-in-sample-selection-then-next-window-oos-evaluation");
  assert.ok(result.folds.length >= 1);
  assert.equal(result.folds[0].trainEnd + 1, result.folds[0].testStart);
  if (result.folds[0].selectedCandidate) {
    assert.ok(["tight-risk", "wide-risk"].includes(result.folds[0].selectedCandidate.id));
    assert.equal(result.folds[0].outOfSample.qualified, result.folds[0].outOfSample.tradeCount >= 1);
  }
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.folds));
});

test("anchored and rolling windows are chronological and OOS windows do not overlap", () => {
  const anchored = validateFxConfluenceWalkForward({ ...base, minimumInSampleTrades: 999 });
  const rolling = validateFxConfluenceWalkForward({ ...base, windowMode: "rolling", minimumInSampleTrades: 999 });
  assert.equal(anchored.folds[0].trainStart, 0);
  assert.equal(rolling.folds[0].trainStart, 0);
  if (rolling.folds.length > 1) assert.equal(rolling.folds[1].trainStart, rolling.folds[1].testStart - base.initialTrainingCandles);
  for (let i = 1; i < anchored.folds.length; i++) {
    assert.ok(anchored.folds[i].testStart > anchored.folds[i - 1].testEnd);
    assert.equal(anchored.folds[i].trainEnd + 1, anchored.folds[i].testStart);
  }
  assert.ok(anchored.folds.every(fold => fold.status === "no-qualified-in-sample-candidate"));
});

test("candidate metadata is not passed into the strict backtest input and results are deterministic", () => {
  const input = structuredClone(base);
  const before = JSON.stringify(input);
  const first = validateFxConfluenceWalkForward(input);
  const second = validateFxConfluenceWalkForward(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(input), before);
});

test("rejects overlapping OOS steps, invalid modes, sparse candles and unknown fields", () => {
  assert.throws(() => validateFxConfluenceWalkForward({ ...base, stepCandles: 4 }), { code: "INVALID_FX_VALIDATION_WINDOW" });
  assert.throws(() => validateFxConfluenceWalkForward({ ...base, windowMode: "random" }), { code: "INVALID_FX_VALIDATION_MODE" });
  assert.throws(() => validateFxConfluenceWalkForward({ ...base, unexpected: true }), { code: "UNEXPECTED_FX_VALIDATION_FIELD" });
  const sparse = [...candles];
  delete sparse[2];
  assert.throws(() => validateFxConfluenceWalkForward({ ...base, candles: sparse }), { code: "INVALID_FX_VALIDATION_CANDLES" });
});

test("rejects validation workloads that exceed the bounded compute budget", () => {
  const longSeries = Array.from({ length: 5000 }, () => ({ open: "1", high: "1", low: "1", close: "1" }));
  assert.throws(() => validateFxConfluenceWalkForward({
    ...base, candles: longSeries, initialTrainingCandles: 10, testCandles: 2, stepCandles: 2
  }), { code: "FX_VALIDATION_WORK_BUDGET_EXCEEDED" });
});

test("rejects duplicate candidate ids and candidate grids outside supported bounds", () => {
  assert.throws(() => validateFxConfluenceWalkForward({ ...base, candidates: [{ id: "same" }, { id: "same" }] }), { code: "DUPLICATE_FX_VALIDATION_CANDIDATE_ID" });
  assert.throws(() => validateFxConfluenceWalkForward({ ...base, candidates: [{}, { unknown: true }] }), { code: "UNEXPECTED_FX_VALIDATION_CANDIDATE_FIELD" });
});
