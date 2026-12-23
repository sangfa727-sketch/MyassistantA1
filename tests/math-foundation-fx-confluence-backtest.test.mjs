import test from "node:test";
import assert from "node:assert/strict";
import { backtestFxConfluence } from "../lib/math-foundation/fx-confluence-backtest.mjs";

const candles = [
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "10", high: "12", low: "9", close: "11" },
  { open: "10", high: "11", low: "9", close: "9.5" },
  { open: "10", high: "10.5", low: "9", close: "9.5" },
  { open: "11", high: "13", low: "10", close: "12.5" },
  { open: "12.5", high: "13", low: "12", close: "12.8" },
  { open: "12.8", high: "13.2", low: "12.4", close: "13" }
];
const base = {
  candles, swingLeftBars: 1, swingRightBars: 1, stopLossDistance: "100",
  takeProfitDistance: "200", initialEquity: "10000", riskPercent: "1"
};

test("FX confluence backtest enters only at the candle after a completed signal", () => {
  const result = backtestFxConfluence(base);
  assert.equal(result.version, "1.35.0");
  assert.ok(result.summary.tradeCount >= 1);
  assert.equal(result.trades[0].signalIndex, 4);
  assert.equal(result.trades[0].entryIndex, 5);
  assert.equal(result.trades[0].exitReason, "end-of-data");
  assert.equal(result.summary.initialEquity, 10000);
  assert.equal(result.assumptions.drawdown.includes("intratrade floating drawdown is not included"), true);
  assert.ok(Object.hasOwn(result.summary, "grossProfitFactor"));
  assert.ok(Object.hasOwn(result.summary, "netProfitFactor"));
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.trades));
});

test("cost assumptions are charged and reduce net R", () => {
  const gross = backtestFxConfluence(base);
  const net = backtestFxConfluence({
    ...base, spreadPrice: "0.02", slippagePricePerSide: "0.01",
    commissionPerUnitPerSide: "0.5", swapPerUnitPerBar: "0.1"
  });
  assert.equal(net.trades.length, gross.trades.length);
  assert.ok(net.trades[0].netPnl < gross.trades[0].netPnl);
});

test("stop-first policy resolves same-candle stop and target collision conservatively", () => {
  const collisionCandles = [...candles.slice(0, 5),
    { open: "12.5", high: "300", low: "1", close: "12.8" },
    { open: "12.8", high: "13.2", low: "12.4", close: "13" }
  ];
  const result = backtestFxConfluence({ ...base, candles: collisionCandles, stopLossDistance: "1", takeProfitDistance: "1" });
  if (result.trades.length) assert.equal(result.trades[0].exitReason, "stop-loss");
});

test("no-trade and open-position outcomes are explicit", () => {
  const result = backtestFxConfluence({ ...base, minScore: 9, forceCloseAtEnd: false });
  assert.equal(result.summary.tradeCount, 0);
  assert.equal(result.summary.winRatePercent, null);
  assert.equal(result.summary.expectancyR, null);
});

test("rejects malformed configuration, invalid OHLC and unexpected fields", () => {
  assert.throws(() => backtestFxConfluence(null), { code: "INVALID_FX_BACKTEST_INPUT" });
  assert.throws(() => backtestFxConfluence({ ...base, unknown: true }), { code: "UNEXPECTED_FX_BACKTEST_FIELD" });
  assert.throws(() => backtestFxConfluence({ ...base, riskPercent: "101" }), { code: "INVALID_FX_BACKTEST_RISK" });
  assert.throws(() => backtestFxConfluence({ ...base, stopLossDistance: "0" }), { code: "INVALID_FX_BACKTEST_VALUE" });
  assert.throws(() => backtestFxConfluence({ ...base, candles: [{ open: "2", high: "1", low: "1", close: "2" }, ...candles.slice(1)] }), { code: "INVALID_FX_BACKTEST_OHLC" });
});

test("results are deterministic and caller candle data is not mutated", () => {
  const source = structuredClone(candles);
  const before = JSON.stringify(source);
  const first = backtestFxConfluence({ ...base, candles: source });
  const second = backtestFxConfluence({ ...base, candles: source });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(source), before);
  assert.ok(first.trades.every(trade => Object.isFrozen(trade)));
});
