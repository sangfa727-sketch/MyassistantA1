import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFxRegimeConditionalOos } from "../lib/math-foundation/fx-regime-conditional-oos.mjs";

const start = Date.UTC(2026, 0, 1);
const flat = (i, offset = 0) => ({
  open: "20", high: "20.5", low: "19.5", close: "20",
  timestamp: start + (i + offset) * 60_000
});
const pattern = [
  { open: "29", high: "30", low: "28", close: "29" },
  { open: "30", high: "32", low: "29", close: "31" },
  { open: "30", high: "31", low: "29", close: "29.5" },
  { open: "30", high: "30.5", low: "29", close: "29.5" },
  { open: "31", high: "33", low: "30", close: "32.5" }
];
const developmentCandles = [
  ...Array.from({ length: 35 }, (_, i) => flat(i)),
  ...pattern.map((candle, i) => ({ ...candle, timestamp: start + (35 + i) * 60_000 }))
];
const holdoutCandles = Array.from({ length: 8 }, (_, i) => ({
  open: "32", high: "32.5", low: "31.5", close: "32",
  timestamp: start + (40 + i) * 60_000
}));
const input = {
  developmentCandles,
  holdoutCandles,
  selectedParameters: { stopLossDistance: "100", takeProfitDistance: "200", swingLeftBars: 1, swingRightBars: 1 },
  baseOptions: { initialEquity: "10000", riskPercent: "1", spreadPrice: "0.01" },
  regimeOptions: { adxPeriod: 5, atrPeriod: 5 },
  minimumOverallTrades: 1,
  minimumRegimeTrades: 2
};

test("attributes holdout trades to regime labels observed only through each signal candle", () => {
  const result = evaluateFxRegimeConditionalOos(input);
  assert.equal(result.version, "1.37.0");
  assert.equal(result.method, "frozen-configuration-holdout-trades-attributed-to-point-in-time-adx-atr-regimes");
  assert.equal(result.overall.tradeCount, 1);
  assert.equal(result.overall.status, "qualified");
  assert.equal(result.trades[0].signalIndex, 39);
  assert.equal(result.trades[0].entryIndex, 40);
  assert.equal(result.trades[0].regimeObservedThroughIndex, 39);
  assert.ok(["ranging", "transition", "trending-bullish", "trending-bearish"].includes(result.trades[0].signalRegime));
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.trades));
});

test("keeps low-sample regimes visible but explicitly unqualified", () => {
  const result = evaluateFxRegimeConditionalOos(input);
  const populated = Object.values(result.byMarketRegime).filter(item => item.tradeCount > 0);
  assert.equal(populated.length, 1);
  assert.equal(populated[0].status, "insufficient-trades");
  assert.equal(populated[0].qualified, false);
});

test("does not mutate input and produces deterministic output", () => {
  const copy = structuredClone(input);
  const before = JSON.stringify(copy);
  const first = evaluateFxRegimeConditionalOos(copy);
  const second = evaluateFxRegimeConditionalOos(copy);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(copy), before);
});

test("rejects non-chronological or partially timestamped development and holdout data", () => {
  const duplicate = [...holdoutCandles];
  duplicate[0] = { ...duplicate[0], timestamp: developmentCandles.at(-1).timestamp };
  assert.throws(() => evaluateFxRegimeConditionalOos({ ...input, holdoutCandles: duplicate }), {
    code: "NON_CHRONOLOGICAL_FX_REGIME_OOS_CANDLES"
  });
  const partial = developmentCandles.map((candle, index) => index === 2 ? (({ timestamp, ...rest }) => rest)(candle) : candle);
  assert.throws(() => evaluateFxRegimeConditionalOos({ ...input, developmentCandles: partial }), {
    code: "INVALID_FX_REGIME_OOS_TIMESTAMP"
  });
});

test("rejects insufficient warmup, sparse windows, invalid thresholds and unknown fields", () => {
  assert.throws(() => evaluateFxRegimeConditionalOos({ ...input, developmentCandles: developmentCandles.slice(0, 6) }), {
    code: "INSUFFICIENT_FX_REGIME_WARMUP"
  });
  const sparse = [...developmentCandles];
  delete sparse[2];
  assert.throws(() => evaluateFxRegimeConditionalOos({ ...input, developmentCandles: sparse }), {
    code: "INVALID_FX_REGIME_OOS_CANDLES"
  });
  assert.throws(() => evaluateFxRegimeConditionalOos({ ...input, regimeOptions: { unknown: true } }), {
    code: "UNEXPECTED_FX_REGIME_OOS_OPTION"
  });
  assert.throws(() => evaluateFxRegimeConditionalOos({ ...input, regimeOptions: { adxPeriod: 1 } }), {
    code: "INVALID_FX_REGIME_PERIOD"
  });
  assert.throws(() => evaluateFxRegimeConditionalOos({ ...input, unknown: true }), {
    code: "UNEXPECTED_FX_REGIME_OOS_FIELD"
  });
});
