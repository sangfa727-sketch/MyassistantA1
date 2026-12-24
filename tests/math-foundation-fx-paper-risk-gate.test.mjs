import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFxPaperRiskGate } from "../lib/math-foundation/fx-paper-risk-gate.mjs";

const base = {
  equity: "9800",
  peakEquity: "10000",
  dayStartEquity: "10000",
  dailyRealizedPnl: "-100",
  consecutiveLosses: 1,
  tradesToday: 3,
  openPositions: 1,
  currentSpreadPips: "0.8",
  marketDataAgeSeconds: "2",
  limits: {
    maxDailyLossPercent: "3",
    maxDrawdownPercent: "10",
    maxConsecutiveLosses: 5,
    maxTradesPerDay: 10,
    maxOpenPositions: 3,
    maxSpreadPips: "2",
    maxMarketDataAgeSeconds: "10"
  }
};

test("returns clear gate below all warning thresholds", () => {
  const result = evaluateFxPaperRiskGate(base);
  assert.equal(result.version, "1.39.0");
  assert.equal(result.status, "clear");
  assert.equal(result.allowNewTrades, true);
  assert.equal(result.requiresOperatorReview, false);
  assert.equal(result.snapshot.dailyRealizedLossPercent, "1");
  assert.equal(result.snapshot.peakToCurrentDrawdownPercent, "2");
  assert.ok(result.checks.every(check => check.state === "clear"));
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.checks));
});

test("warning threshold fails closed before a hard limit is reached", () => {
  const result = evaluateFxPaperRiskGate({
    ...base,
    dailyRealizedPnl: "-2.4%",
  });
  assert.fail("invalid decimal must throw before evaluating a warning state");
});

test("reports warning and blocks new trades at configured utilization", () => {
  const result = evaluateFxPaperRiskGate({ ...base, dailyRealizedPnl: "-2.4" });
  assert.equal(result.status, "warning");
  assert.equal(result.allowNewTrades, false);
  assert.equal(result.requiresOperatorReview, true);
  assert.equal(result.checks.find(check => check.key === "daily-loss").state, "warning");
});

test("blocks at equality and above for daily loss, drawdown, streak, count, positions, spread and stale data", () => {
  const cases = [
    { dailyRealizedPnl: "-300", key: "daily-loss" },
    { equity: "9000", key: "equity-drawdown" },
    { consecutiveLosses: 5, key: "consecutive-losses" },
    { tradesToday: 10, key: "trades-per-day" },
    { openPositions: 4, key: "open-positions" },
    { currentSpreadPips: "2", key: "spread" },
    { marketDataAgeSeconds: "10", key: "market-data-age" }
  ];
  for (const item of cases) {
    const result = evaluateFxPaperRiskGate({ ...base, ...item });
    assert.equal(result.status, "blocked", item.key);
    assert.equal(result.allowNewTrades, false, item.key);
    assert.equal(result.checks.find(check => check.key === item.key).state, "blocked", item.key);
  }
});

test("does not mutate input and is deterministic", () => {
  const input = structuredClone(base);
  const before = JSON.stringify(input);
  assert.deepEqual(evaluateFxPaperRiskGate(input), evaluateFxPaperRiskGate(input));
  assert.equal(JSON.stringify(input), before);
});

test("validates complete limits, equity relationships, counts and unknown fields", () => {
  assert.throws(() => evaluateFxPaperRiskGate({ ...base, extra: true }), { code: "UNEXPECTED_FX_PAPER_RISK_FIELD" });
  assert.throws(() => evaluateFxPaperRiskGate({ ...base, limits: { ...base.limits, maxSpreadPips: undefined } }), { code: "MISSING_FX_PAPER_RISK_LIMIT" });
  assert.throws(() => evaluateFxPaperRiskGate({ ...base, peakEquity: "9700" }), { code: "INVALID_FX_PAPER_RISK_EQUITY" });
  assert.throws(() => evaluateFxPaperRiskGate({ ...base, tradesToday: -1 }), { code: "INVALID_FX_PAPER_RISK_COUNT" });
  assert.throws(() => evaluateFxPaperRiskGate({ ...base, limits: { ...base.limits, unbounded: true } }), { code: "UNEXPECTED_FX_PAPER_RISK_LIMIT" });
  assert.throws(() => evaluateFxPaperRiskGate({ ...base, warningAtPercent: "100" }), { code: "INVALID_FX_PAPER_RISK_WARNING" });
});

test("handles profitable day without treating profit as daily loss", () => {
  const result = evaluateFxPaperRiskGate({ ...base, dailyRealizedPnl: "250" });
  assert.equal(result.snapshot.dailyRealizedLossPercent, "0");
  assert.equal(result.status, "clear");
});
