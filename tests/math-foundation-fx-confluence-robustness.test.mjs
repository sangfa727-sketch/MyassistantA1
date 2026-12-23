import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFxConfluenceRobustness } from "../lib/math-foundation/fx-confluence-robustness.mjs";

const candle = { open: "10", high: "10.5", low: "9.5", close: "10" };
const developmentCandles = Array.from({ length: 24 }, (_, i) => ({
  ...candle, timestamp: Date.UTC(2026, 0, 1) + i * 60_000
}));
const holdoutCandles = Array.from({ length: 8 }, (_, i) => ({
  ...candle, timestamp: Date.UTC(2026, 0, 1) + (24 + i) * 60_000
}));
const base = {
  developmentCandles, holdoutCandles,
  selectedParameters: { stopLossDistance: "0.5", takeProfitDistance: "1", swingLeftBars: 1, swingRightBars: 1 },
  sensitivityCandidates: [
    { stopLossDistance: "0.6", takeProfitDistance: "1", swingLeftBars: 1, swingRightBars: 1 },
    { stopLossDistance: "0.5", takeProfitDistance: "1.2", swingLeftBars: 1, swingRightBars: 1 }
  ],
  baseOptions: { initialEquity: "10000", riskPercent: "1", spreadPrice: "0.01" },
  minimumDevelopmentTrades: 1,
  minimumHoldoutTrades: 1
};

test("final holdout uses frozen selected parameters and reports development-only sensitivity", () => {
  const result = evaluateFxConfluenceRobustness(base);
  assert.equal(result.version, "1.35.0");
  assert.equal(result.method, "frozen-configuration-final-chronological-holdout-with-development-only-sensitivity");
  assert.equal(result.sensitivity.candidateCount, 3);
  assert.equal(result.finalHoldout.status, "insufficient-trades");
  assert.equal(result.finalHoldout.metrics.tradeCount, 0);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.sensitivity.candidates));
  assert.ok(Object.isFrozen(result.finalHoldout.trades));
});

test("holdout data is later than development and timestamp boundary must be strictly increasing", () => {
  const duplicate = [...holdoutCandles];
  duplicate[0] = { ...duplicate[0], timestamp: developmentCandles.at(-1).timestamp };
  assert.throws(() => evaluateFxConfluenceRobustness({ ...base, holdoutCandles: duplicate }), {
    code: "NON_CHRONOLOGICAL_FX_ROBUSTNESS_CANDLES"
  });
});

test("timestamps must be complete when supplied", () => {
  const partial = developmentCandles.map((item, index) => index === 3 ? { open: item.open, high: item.high, low: item.low, close: item.close } : item);
  assert.throws(() => evaluateFxConfluenceRobustness({ ...base, developmentCandles: partial }), {
    code: "INVALID_FX_ROBUSTNESS_TIMESTAMP"
  });
});

test("rejects duplicate configurations and unknown input or parameter fields", () => {
  assert.throws(() => evaluateFxConfluenceRobustness({
    ...base, sensitivityCandidates: [base.selectedParameters]
  }), { code: "DUPLICATE_FX_ROBUSTNESS_CANDIDATE" });
  assert.throws(() => evaluateFxConfluenceRobustness({ ...base, unexpected: true }), {
    code: "UNEXPECTED_FX_ROBUSTNESS_FIELD"
  });
  assert.throws(() => evaluateFxConfluenceRobustness({
    ...base, selectedParameters: { ...base.selectedParameters, unknown: true }
  }), { code: "UNEXPECTED_FX_ROBUSTNESS_PARAMETER" });
});

test("caller inputs remain unchanged and output is deterministic", () => {
  const input = structuredClone(base);
  const before = JSON.stringify(input);
  const first = evaluateFxConfluenceRobustness(input);
  const second = evaluateFxConfluenceRobustness(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(input), before);
});

test("rejects insufficient, sparse and oversized candle windows", () => {
  const sparse = [...developmentCandles];
  delete sparse[2];
  assert.throws(() => evaluateFxConfluenceRobustness({ ...base, developmentCandles: sparse }), {
    code: "INVALID_FX_ROBUSTNESS_CANDLES"
  });
  assert.throws(() => evaluateFxConfluenceRobustness({ ...base, holdoutCandles: holdoutCandles.slice(0, 5) }), {
    code: "INVALID_FX_ROBUSTNESS_CANDLES"
  });
});

test("final holdout can enter only at its first open from the final development close signal", () => {
  const pattern = [
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "10", high: "12", low: "9", close: "11" },
    { open: "10", high: "11", low: "9", close: "9.5" },
    { open: "10", high: "10.5", low: "9", close: "9.5" },
    { open: "11", high: "13", low: "10", close: "12.5" }
  ].map(item => Object.fromEntries(Object.entries(item).map(([key, value]) => [key, String(Number(value) + 20)])));
  const development = [
    ...Array.from({ length: 15 }, (_, i) => ({ open: "20", high: "20.5", low: "19.5", close: "20", timestamp: Date.UTC(2026, 1, 1) + i * 60_000 })),
    ...pattern.map((item, i) => ({ ...item, timestamp: Date.UTC(2026, 1, 1) + (15 + i) * 60_000 }))
  ];
  const holdout = Array.from({ length: 8 }, (_, i) => ({
    open: "32", high: "32.5", low: "31.5", close: "32",
    timestamp: Date.UTC(2026, 1, 1) + (20 + i) * 60_000
  }));
  const result = evaluateFxConfluenceRobustness({
    developmentCandles: development,
    holdoutCandles: holdout,
    selectedParameters: { stopLossDistance: "100", takeProfitDistance: "200", swingLeftBars: 1, swingRightBars: 1 },
    baseOptions: { initialEquity: "10000", riskPercent: "1" },
    minimumDevelopmentTrades: 1,
    minimumHoldoutTrades: 1
  });
  assert.equal(result.finalHoldout.metrics.tradeCount, 1);
  assert.equal(result.finalHoldout.trades[0].signalIndex, 19);
  assert.equal(result.finalHoldout.trades[0].entryIndex, 20);
  assert.equal(result.finalHoldout.trades[0].exitReason, "end-of-data");
});
