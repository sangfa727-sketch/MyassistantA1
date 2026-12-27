import test from "node:test";
import assert from "node:assert/strict";
import { analyzeFxConfluence, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const bullish = [
  {open:"9",high:"10",low:"8",close:"9"},
  {open:"10",high:"12",low:"9",close:"11"},
  {open:"10",high:"11",low:"9",close:"9.5"},
  {open:"10",high:"10.5",low:"9",close:"9.5"},
  {open:"11",high:"13",low:"10",close:"12.5"}
];

test("FX confluence combines confirmed structure and active order block into directional evidence", () => {
  const input = { candles: bullish, swingLeftBars: 1, swingRightBars: 1 };
  const result = analyzeFxConfluence(input);
  assert.equal(MATH_FOUNDATION_VERSION, "1.57.0");
  assert.equal(result.version, "1.32.0");
  assert.equal(result.summary.bias, "bullish");
  assert.equal(result.bullish.score, 5);
  assert.deepEqual(result.bullish.evidence.map(item => item.code), ["structure-trend", "latest-structure-break", "active-order-block"]);
  assert.equal(result.bullish.orderBlock.status, "active");
  assert.equal(result.bearish.score, 0);
});

test("explicit trade plan receives independent gross risk/reward analysis", () => {
  const result = analyzeFxConfluence({
    candles: bullish, swingLeftBars: 1, swingRightBars: 1,
    tradePlan: { direction: "long", entryPrice: "12", stopLossPrice: "9", takeProfitPrice: "18" }
  });
  assert.equal(result.riskReward.rewardToRisk, "2");
  assert.equal(result.tradePlanAlignment, "aligned");
});

test("neutral bias is retained when evidence is below threshold or conflicting", () => {
  const result = analyzeFxConfluence({
    candles: bullish, swingLeftBars: 1, swingRightBars: 1, minScore: 9
  });
  assert.equal(result.summary.bias, "neutral");
  assert.equal(result.tradePlanAlignment, null);
});

test("result is deterministic, deeply immutable at public collection boundaries and input-safe", () => {
  const inputCandles = structuredClone(bullish);
  const before = JSON.stringify(inputCandles);
  const result = analyzeFxConfluence({ candles: inputCandles, swingLeftBars: 1, swingRightBars: 1 });
  assert.deepEqual(analyzeFxConfluence({ candles: inputCandles, swingLeftBars: 1, swingRightBars: 1 }), result);
  assert.equal(JSON.stringify(inputCandles), before);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.bullish.evidence), true);
  assert.equal(Object.isFrozen(result.components), true);
});

test("rejects unexpected fields and invalid scoring/lookback options", () => {
  assert.throws(() => analyzeFxConfluence({ candles: bullish, extra: true }), { code: "UNEXPECTED_FX_CONFLUENCE_FIELD" });
  assert.throws(() => analyzeFxConfluence({ candles: bullish, minScore: 10 }), { code: "INVALID_FX_CONFLUENCE_SCORE" });
  assert.throws(() => analyzeFxConfluence({ candles: bullish, sweepLookbackBars: 0 }), { code: "INVALID_FX_CONFLUENCE_LOOKBACK" });
  assert.throws(() => analyzeFxConfluence({ candles: bullish, tradePlan: { direction: "long", entryPrice: "12", stopLossPrice: "13", takeProfitPrice: "18" } }), { code: "INVALID_TRADE_LEVELS" });
});


test("FX confluence rejects hostile top-level and trade-plan getters without executing them", () => {
  let topExecuted = false;
  const top = { candles: bullish };
  Object.defineProperty(top, "candles", { enumerable: true, get() { topExecuted = true; return bullish; } });
  assert.throws(() => analyzeFxConfluence(top), { code: "INVALID_FX_CONFLUENCE_INPUT" });
  assert.equal(topExecuted, false);

  let planExecuted = false;
  const tradePlan = { direction: "long", entryPrice: "12", stopLossPrice: "9", takeProfitPrice: "18" };
  Object.defineProperty(tradePlan, "direction", { enumerable: true, get() { planExecuted = true; return "long"; } });
  assert.throws(() => analyzeFxConfluence({ candles: bullish, tradePlan }), { code: "INVALID_FX_CONFLUENCE_TRADE_PLAN" });
  assert.equal(planExecuted, false);
});

test("FX confluence rejects symbol and hidden properties on input and trade plan", () => {
  const symbolInput = { candles: bullish };
  Object.defineProperty(symbolInput, Symbol("hidden"), { value: true });
  assert.throws(() => analyzeFxConfluence(symbolInput), { code: "INVALID_FX_CONFLUENCE_INPUT" });

  const hiddenPlan = { direction: "long", entryPrice: "12", stopLossPrice: "9", takeProfitPrice: "18" };
  Object.defineProperty(hiddenPlan, "hidden", { value: true });
  assert.throws(() => analyzeFxConfluence({ candles: bullish, tradePlan: hiddenPlan }), { code: "INVALID_FX_CONFLUENCE_TRADE_PLAN" });

  const symbolPlan = { direction: "long", entryPrice: "12", stopLossPrice: "9", takeProfitPrice: "18" };
  Object.defineProperty(symbolPlan, Symbol("hidden"), { value: true });
  assert.throws(() => analyzeFxConfluence({ candles: bullish, tradePlan: symbolPlan }), { code: "INVALID_FX_CONFLUENCE_TRADE_PLAN" });
});
