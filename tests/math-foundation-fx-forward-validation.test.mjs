import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFxForwardValidation } from "../lib/math-foundation/fx-forward-validation.mjs";

const start = Date.UTC(2026, 0, 1);
const flat = i => ({
  open: "20", high: "20.5", low: "19.5", close: "20",
  timestamp: start + i * 60_000
});
const pattern = [
  { open: "29", high: "30", low: "28", close: "29" },
  { open: "30", high: "32", low: "29", close: "31" },
  { open: "30", high: "31", low: "29", close: "29.5" },
  { open: "30", high: "30.5", low: "29", close: "29.5" },
  { open: "31", high: "33", low: "30", close: "32.5" }
];
const warmupCandles = [
  ...Array.from({ length: 35 }, (_, i) => flat(i)),
  ...pattern.map((candle, i) => ({ ...candle, timestamp: start + (35 + i) * 60_000 }))
];
const forwardCandles = Array.from({ length: 8 }, (_, i) => ({
  open: "32", high: "32.5", low: "31.5", close: "32",
  timestamp: start + (40 + i) * 60_000
}));
const input = {
  warmupCandles,
  forwardCandles,
  frozenParameters: { stopLossDistance: "100", takeProfitDistance: "200", swingLeftBars: 1, swingRightBars: 1 },
  executionOptions: {
    initialEquity: "10000", riskPercent: "1", spreadPrice: "0.01",
    slippagePricePerSide: "0.001", commissionPerUnitPerSide: "0", swapPerUnitPerBar: "0"
  },
  minimumForwardTrades: 1
};

test("replays only the forward window using frozen parameters and explicit costs", () => {
  const result = evaluateFxForwardValidation(input);
  assert.equal(result.version, "1.39.0");
  assert.equal(result.method, "frozen-parameter-chronological-forward-ohlc-paper-replay");
  assert.equal(result.status, "sample-qualified");
  assert.equal(result.forwardCandleCount, 8);
  assert.equal(result.summary.tradeCount, 1);
  assert.equal(result.trades[0].signalIndex, 39);
  assert.equal(result.trades[0].entryIndex, 40);
  assert.ok(result.events.some(event => event.type === "paper-trade-opened" && event.candleIndex === 40));
  assert.ok(result.events.some(event => event.type === "paper-trade-closed"));
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.events));
});

test("reports insufficient forward samples without implying performance quality", () => {
  const result = evaluateFxForwardValidation({ ...input, minimumForwardTrades: 2 });
  assert.equal(result.status, "insufficient-forward-trades");
  assert.equal(result.sampleQualified, false);
  assert.match(result.methodology.sampleGate, /not evidence of profitability/);
});

test("does not mutate input and remains deterministic", () => {
  const copy = structuredClone(input);
  const before = JSON.stringify(copy);
  assert.deepEqual(evaluateFxForwardValidation(copy), evaluateFxForwardValidation(copy));
  assert.equal(JSON.stringify(copy), before);
});

test("rejects timestamp gaps, protected overrides, sparse arrays and unknown fields", () => {
  const duplicate = [...forwardCandles];
  duplicate[0] = { ...duplicate[0], timestamp: warmupCandles.at(-1).timestamp };
  assert.throws(() => evaluateFxForwardValidation({ ...input, forwardCandles: duplicate }), {
    code: "NON_CHRONOLOGICAL_FX_FORWARD_CANDLES"
  });
  assert.throws(() => evaluateFxForwardValidation({
    ...input, frozenParameters: { ...input.frozenParameters, tradeStartIndex: 0 }
  }), { code: "PROTECTED_FX_FORWARD_OPTION" });
  const sparse = [...forwardCandles];
  delete sparse[2];
  assert.throws(() => evaluateFxForwardValidation({ ...input, forwardCandles: sparse }), {
    code: "INVALID_FX_FORWARD_CANDLES"
  });
  assert.throws(() => evaluateFxForwardValidation({ ...input, unexpected: true }), {
    code: "UNEXPECTED_FX_FORWARD_FIELD"
  });
});
