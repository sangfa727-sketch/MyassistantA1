import test from "node:test";
import assert from "node:assert/strict";
import { analyzeCandles, calculateSMA, calculateRSI } from "../lib/math-foundation/market.mjs";
import { calculatePositionSize, calculateTradeRiskReward, calculateTradeExpectancy } from "../lib/math-foundation/trading-risk.mjs";

test("OHLC candle metrics validate geometry and derive wick/body percentages", () => {
  const result = analyzeCandles({ candles: [
    { open: "10", high: "13", low: "9", close: "12", volume: "100" },
    { open: "12", high: "12", low: "12", close: "12", volume: "0" }
  ] });
  assert.equal(result.candles[0].direction, "bullish");
  assert.equal(result.candles[0].range, "4");
  assert.equal(result.candles[0].body, "2");
  assert.equal(result.candles[0].upperWick, "1");
  assert.equal(result.candles[0].lowerWick, "1");
  assert.equal(result.candles[0].bodyPercentOfRange, "50");
  assert.equal(result.candles[1].isDoji, true);
  assert.equal(result.summary.bullish, 1);
  assert.equal(result.summary.neutral, 1);
  assert.ok(Object.isFrozen(result.candles));
});

test("OHLC rejects invalid order, unknown fields, sparse series and unsafe lengths", () => {
  assert.throws(() => analyzeCandles({ candles: [{ open: "10", high: "9", low: "8", close: "9" }] }), { code: "INVALID_OHLC_ORDER" });
  assert.throws(() => analyzeCandles({ candles: [{ open: "1", high: "2", low: "0", close: "1", extra: "x" }] }), { code: "UNEXPECTED_MARKET_FIELD" });
  assert.throws(() => analyzeCandles({ candles: new Array(1) }), { code: "INVALID_CANDLE_SERIES" });
});

test("SMA and Wilder RSI calculate deterministic values and insufficient-data state", () => {
  assert.equal(calculateSMA({ values: ["1", "2", "3", "4"], period: 3 }).value, "3");
  assert.equal(calculateRSI({ closes: ["1", "2", "3", "4", "5"], period: 3 }).value, "100");
  assert.equal(calculateRSI({ closes: ["1", "2"], period: 3 }).status, "insufficient-data");
  assert.equal(calculateRSI({ closes: ["5", "4", "3", "2"], period: 2 }).value, "0");
});

test("position sizing respects account risk and stop distance", () => {
  const result = calculatePositionSize({ accountEquity: "10000", riskPercent: "1", entryPrice: "1.1000", stopLossPrice: "1.0900", valuePerPriceUnit: "100000", direction: "long" });
  assert.equal(result.riskAmount, "100");
  assert.equal(result.riskPerUnit, "1000");
  assert.equal(result.positionQuantity, "0.1");
  assert.equal(result.estimatedRisk, "100");
});

test("risk reward validates trade levels and computes both long and short ratios", () => {
  assert.equal(calculateTradeRiskReward({ entryPrice: "100", stopLossPrice: "95", takeProfitPrice: "110", direction: "long" }).rewardToRisk, "2");
  assert.equal(calculateTradeRiskReward({ entryPrice: "100", stopLossPrice: "105", takeProfitPrice: "90", direction: "short" }).rewardToRisk, "2");
  assert.throws(() => calculateTradeRiskReward({ entryPrice: "100", stopLossPrice: "101", takeProfitPrice: "110", direction: "long" }), { code: "INVALID_TRADE_LEVELS" });
});

test("trade expectancy subtracts costs and distinguishes gross from net edge", () => {
  const result = calculateTradeExpectancy({ winRatePercent: "40", averageWinR: "2", averageLossR: "1", costsR: "0.1" });
  assert.equal(result.grossExpectancyR, "0.2");
  assert.equal(result.netExpectancyR, "0.1");
  assert.equal(result.profitableAfterCosts, true);
  assert.equal(calculateTradeExpectancy({ winRatePercent: "40", averageWinR: "1", averageLossR: "1", costsR: "0.1" }).profitableAfterCosts, false);
});

test("trading risk rejects invalid direction, levels and percentages", () => {
  assert.throws(() => calculatePositionSize({ accountEquity: "1000", riskPercent: "101", entryPrice: "10", stopLossPrice: "9", valuePerPriceUnit: "1", direction: "long" }), { code: "INVALID_TRADING_RISK_INPUT" });
  assert.throws(() => calculatePositionSize({ accountEquity: "1000", riskPercent: "1", entryPrice: "10", stopLossPrice: "11", valuePerPriceUnit: "1", direction: "long" }), { code: "INVALID_STOP_LOSS" });
  assert.throws(() => calculateTradeExpectancy({ winRatePercent: "101", averageWinR: "2", averageLossR: "1" }), { code: "INVALID_EXPECTANCY_INPUT" });
});

test("market calculations accept signed commodity prices and reject sparse indicator inputs", () => {
  const candles = analyzeCandles({ candles: [{ open: "-2", high: "1", low: "-3", close: "0", volume: "4" }] });
  assert.equal(candles.candles[0].range, "4");
  assert.equal(calculateSMA({ values: ["-3", "-2", "-1"], period: 3 }).value, "-2");
  assert.throws(() => calculateSMA({ values: Object.assign(new Array(3), { 0: "1", 2: "3" }), period: 3 }), { code: "INVALID_INDICATOR_SERIES" });
  assert.throws(() => calculateRSI({ closes: Object.assign(new Array(3), { 0: "1", 2: "3" }), period: 2 }), { code: "INVALID_INDICATOR_SERIES" });
});

test("signed commodity trade prices are valid when long/short levels are ordered correctly", () => {
  assert.equal(calculateTradeRiskReward({ entryPrice: "-10", stopLossPrice: "-12", takeProfitPrice: "-6", direction: "long" }).rewardToRisk, "2");
});
