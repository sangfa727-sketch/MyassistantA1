import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTradingPerformance } from "../lib/math-foundation/trading-performance.mjs";

const base = {
  tradeResultsR: ["2", "-1", "0", "1.5", "-0.5", "1"],
  periodReturnsPercent: ["1", "-0.5", "1.5", "-0.25", "0.75"],
  riskFreeRatePercentPerPeriod: "0.01",
  minimumAcceptableReturnPercentPerPeriod: "0",
  periodsPerYear: 252
};

test("trading performance calculates trade distribution and risk-adjusted metrics", () => {
  const result = analyzeTradingPerformance(base);
  assert.equal(result.tradeCount, 6);
  assert.equal(result.wins, 3);
  assert.equal(result.losses, 2);
  assert.equal(result.breakevenTrades, 1);
  assert.equal(result.winRatePercent, 50);
  assert.equal(result.grossProfitR, 4.5);
  assert.equal(result.grossLossR, 1.5);
  assert.equal(result.netProfitR, 3);
  assert.equal(result.profitFactor, 3);
  assert.equal(result.averageWinR, 1.5);
  assert.equal(result.averageLossR, 0.75);
  assert.equal(result.payoffRatio, 2);
  assert.equal(result.expectancyRPerTrade, 0.5);
  assert.equal(result.longestLosingStreak, 1);
  assert.ok(result.sharpeRatio > 0);
  assert.ok(result.sortinoRatio > 0);
  assert.ok(result.maxDrawdownPercent > 0);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.methodology));
});

test("zero losses, no drawdown and insufficient volatility are explicit nulls", () => {
  const result = analyzeTradingPerformance({
    tradeResultsR: ["1", "2", "0"],
    periodReturnsPercent: ["1", "1", "1"]
  });
  assert.equal(result.profitFactor, null);
  assert.equal(result.averageLossR, null);
  assert.equal(result.payoffRatio, null);
  assert.equal(result.maxDrawdownPercent, 0);
  assert.equal(result.sharpeRatio, null);
  assert.equal(result.calmarRatio, null);
  assert.equal(result.recoveryFactor, null);
});

test("loss-only performance remains measurable without inventing wins", () => {
  const result = analyzeTradingPerformance({
    tradeResultsR: ["-1", "-2", "-1"],
    periodReturnsPercent: ["-1", "-2", "-1", "0.5"]
  });
  assert.equal(result.wins, 0);
  assert.equal(result.profitFactor, 0);
  assert.equal(result.averageWinR, null);
  assert.equal(result.winRatePercent, 0);
  assert.equal(result.longestLosingStreak, 3);
});

test("validates unknown fields, malformed values, sparse arrays and bounds", () => {
  assert.throws(() => analyzeTradingPerformance(null), { code: "INVALID_PERFORMANCE_INPUT" });
  assert.throws(() => analyzeTradingPerformance({ ...base, extra: true }), { code: "UNEXPECTED_PERFORMANCE_FIELD" });
  assert.throws(() => analyzeTradingPerformance({ ...base, tradeResultsR: new Array(2) }), { code: "INVALID_TRADE_SERIES" });
  assert.throws(() => analyzeTradingPerformance({ ...base, periodReturnsPercent: ["1"] }), { code: "INVALID_PERIOD_SERIES" });
  assert.throws(() => analyzeTradingPerformance({ ...base, tradeResultsR: ["not-a-number"] }), { code: "INVALID_PERFORMANCE_VALUE" });
  assert.throws(() => analyzeTradingPerformance({ ...base, periodReturnsPercent: ["-100", "1"] }), { code: "INVALID_PERIOD_RETURN" });
  assert.throws(() => analyzeTradingPerformance({ ...base, periodsPerYear: 0 }), { code: "INVALID_PERIODS_PER_YEAR" });
  assert.throws(() => analyzeTradingPerformance({ ...base, precision: 13 }), { code: "INVALID_PRECISION" });
});

test("accepts negative periodic returns above total loss and negative risk-free rates", () => {
  const result = analyzeTradingPerformance({
    tradeResultsR: ["-0.2", "0.4"],
    periodReturnsPercent: ["-2", "1", "-0.5"],
    riskFreeRatePercentPerPeriod: "-0.01"
  });
  assert.equal(result.periodCount, 3);
  assert.ok(Number.isFinite(result.annualizedReturnPercent));
  assert.ok(Number.isFinite(result.maxDrawdownPercent));
});
