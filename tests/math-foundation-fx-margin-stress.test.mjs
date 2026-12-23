import test from "node:test";
import assert from "node:assert/strict";
import { analyzeFxMarginStress } from "../lib/math-foundation/fx-margin-stress.mjs";

const input = {
  accountCurrency: "USD", equity: "10000",
  positions: [
    { id: "eurusd-long", marginRequiredAccount: "1000" },
    { id: "gbpusd-short", marginRequiredAccount: "1500" }
  ],
  stopOutLevelPercent: "50", marginCallLevelPercent: "100",
  scenarios: [
    { id: "moderate", positionLosses: [{ positionId: "eurusd-long", lossAccount: "300" }, { positionId: "gbpusd-short", lossAccount: "500" }] },
    { id: "severe", positionLosses: [{ positionId: "eurusd-long", lossAccount: "6500" }, { positionId: "gbpusd-short", lossAccount: "3000" }] }
  ]
};

test("FX margin stress aggregates used margin and evaluates scenario margin levels", () => {
  const result = analyzeFxMarginStress(input);
  assert.equal(result.usedMargin, "2500");
  assert.equal(result.scenarios[0].totalStressLoss, "800");
  assert.equal(result.scenarios[0].stressedEquity, "9200");
  assert.equal(result.scenarios[0].marginLevelPercent, "368");
  assert.equal(result.scenarios[0].marginCallTriggered, false);
  assert.equal(result.scenarios[1].marginLevelPercent, "20");
  assert.equal(result.scenarios[1].marginCallTriggered, true);
  assert.equal(result.scenarios[1].stopOutThresholdBreached, true);
  assert.equal(result.worstScenarioId, "severe");
  assert.equal(result.stopOutScenarioCount, 1);
});

test("zero stress remains safe and exact threshold breaches are inclusive", () => {
  const result = analyzeFxMarginStress({
    accountCurrency: "USD", equity: "100", positions: [{ id: "p1", marginRequiredAccount: "100" }],
    stopOutLevelPercent: "50", scenarios: [{ id: "at-stopout", positionLosses: [{ positionId: "p1", lossAccount: "50" }] }]
  });
  assert.equal(result.scenarios[0].marginLevelPercent, "50");
  assert.equal(result.scenarios[0].stopOutThresholdBreached, true);
});

test("FX margin stress validates required data and strict field shapes", () => {
  assert.throws(() => analyzeFxMarginStress({ ...input, equity: "0" }), { code: "INVALID_FX_MARGIN_STRESS_VALUE" });
  assert.throws(() => analyzeFxMarginStress({ ...input, extra: true }), { code: "UNEXPECTED_FX_MARGIN_STRESS_FIELD" });
  assert.throws(() => analyzeFxMarginStress({ ...input, positions: [...input.positions, input.positions[0]] }), { code: "DUPLICATE_FX_MARGIN_STRESS_ID" });
  assert.throws(() => analyzeFxMarginStress({ ...input, scenarios: [{ id: "x", positionLosses: [{ positionId: "eurusd-long", lossAccount: "1" }] }] }), { code: "INCOMPLETE_FX_MARGIN_STRESS_COVERAGE" });
  assert.throws(() => analyzeFxMarginStress({ ...input, marginCallLevelPercent: "40" }), { code: "INVALID_FX_MARGIN_STRESS_THRESHOLD" });
  assert.throws(() => analyzeFxMarginStress({ ...input, scenarios: [{ id: "x", positionLosses: [{ positionId: "unknown", lossAccount: "1" }, { positionId: "gbpusd-short", lossAccount: "1" }] }] }), { code: "UNKNOWN_FX_MARGIN_STRESS_POSITION" });
});

test("FX margin stress rejects negative losses, duplicate scenarios and invalid thresholds", () => {
  assert.throws(() => analyzeFxMarginStress({ ...input, scenarios: [{ id: "x", positionLosses: [{ positionId: "eurusd-long", lossAccount: "-1" }, { positionId: "gbpusd-short", lossAccount: "1" }] }] }), { code: "INVALID_FX_MARGIN_STRESS_VALUE" });
  assert.throws(() => analyzeFxMarginStress({ ...input, scenarios: [input.scenarios[0], input.scenarios[0]] }), { code: "DUPLICATE_FX_MARGIN_STRESS_ID" });
  assert.throws(() => analyzeFxMarginStress({ ...input, stopOutLevelPercent: "-1" }), { code: "INVALID_FX_MARGIN_STRESS_VALUE" });
});

test("FX margin stress is deterministic and returns immutable results", () => {
  const first = analyzeFxMarginStress(input);
  const second = analyzeFxMarginStress(input);
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.scenarios), true);
  assert.equal(Object.isFrozen(first.scenarios[0].positionLosses), true);
});

test("worst scenario ranking uses exact equity before output rounding", () => {
  const result = analyzeFxMarginStress({
    accountCurrency: "USD", equity: "100.00000002", positions: [{ id: "p1", marginRequiredAccount: "100" }],
    stopOutLevelPercent: "0", precision: 0,
    scenarios: [
      { id: "less-loss", positionLosses: [{ positionId: "p1", lossAccount: "0.00000001" }] },
      { id: "more-loss", positionLosses: [{ positionId: "p1", lossAccount: "0.00000002" }] }
    ]
  });
  assert.equal(result.scenarios[0].stressedEquity, "100");
  assert.equal(result.scenarios[1].stressedEquity, "100");
  assert.equal(result.worstScenarioId, "more-loss");
});

test("margin threshold comparisons remain exact at requested zero output precision", () => {
  const result = analyzeFxMarginStress({
    accountCurrency: "USD", equity: "100.004", positions: [{ id: "p1", marginRequiredAccount: "100" }],
    stopOutLevelPercent: "100", precision: 0,
    scenarios: [{ id: "just-above", positionLosses: [{ positionId: "p1", lossAccount: "0" }] }]
  });
  assert.equal(result.scenarios[0].marginLevelPercent, "100");
  assert.equal(result.scenarios[0].stopOutThresholdBreached, false);
});

test("FX margin stress rejects sparse position, scenario and loss arrays", () => {
  const sparsePositions = new Array(2);
  sparsePositions[1] = input.positions[1];
  assert.throws(() => analyzeFxMarginStress({ ...input, positions: sparsePositions }), { code: "SPARSE_FX_MARGIN_STRESS_ARRAY" });
  const sparseScenarios = new Array(2);
  sparseScenarios[1] = input.scenarios[1];
  assert.throws(() => analyzeFxMarginStress({ ...input, scenarios: sparseScenarios }), { code: "SPARSE_FX_MARGIN_STRESS_ARRAY" });
  const sparseLosses = new Array(2);
  sparseLosses[1] = input.scenarios[0].positionLosses[1];
  assert.throws(() => analyzeFxMarginStress({ ...input, scenarios: [{ id: "sparse", positionLosses: sparseLosses }] }), { code: "SPARSE_FX_MARGIN_STRESS_ARRAY" });
});

test("FX margin stress rejects null and non-plain top-level input", () => {
  assert.throws(() => analyzeFxMarginStress(null), { code: "INVALID_FX_MARGIN_STRESS_INPUT" });
  assert.throws(() => analyzeFxMarginStress([]), { code: "INVALID_FX_MARGIN_STRESS_INPUT" });
});


test("margin level precision applies after percentage scaling", () => {
  const result = analyzeFxMarginStress({
    accountCurrency: "USD", equity: "123.456", positions: [{ id: "p1", marginRequiredAccount: "100" }],
    stopOutLevelPercent: "0", precision: 2,
    scenarios: [{ id: "precision", positionLosses: [{ positionId: "p1", lossAccount: "0" }] }]
  });
  assert.equal(result.scenarios[0].marginLevelPercent, "123.46");
});
