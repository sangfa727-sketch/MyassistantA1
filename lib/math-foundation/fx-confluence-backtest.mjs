import { MathFoundationError } from "./decimal.mjs";
import { analyzeFxConfluence } from "./fx-confluence.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const finite = (value, field) => {
  if (!(typeof value === "number" && Number.isFinite(value) || typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))) fail("INVALID_FX_BACKTEST_VALUE", field + " must be a finite number or numeric string.");
  return Number(value);
};
const positive = (value, field) => {
  const result = finite(value, field);
  if (result <= 0) fail("INVALID_FX_BACKTEST_VALUE", field + " must be greater than zero.");
  return result;
};
const nonNegative = (value, field) => {
  const result = finite(value, field);
  if (result < 0) fail("INVALID_FX_BACKTEST_VALUE", field + " cannot be negative.");
  return result;
};
const round = (value, precision) => value === null ? null : Number(value.toFixed(precision));

/**
 * Event-driven OHLC backtest for FX confluence. A signal is observed only
 * after candle close and enters at the next candle open. Intrabar collisions
 * resolve stop-first. Costs and risk sizing are explicit input assumptions.
 */
export function backtestFxConfluence(input = {}) {
  if (!plain(input)) fail("INVALID_FX_BACKTEST_INPUT", "Input must be a plain object.");
  const allowed = [
    "candles", "stopLossDistance", "takeProfitDistance", "initialEquity", "riskPercent",
    "valuePerPriceUnit", "spreadPrice", "slippagePricePerSide", "commissionPerUnitPerSide",
    "swapPerUnitPerBar", "swingLeftBars", "swingRightBars", "minScore", "sweepLookbackBars",
    "zoneLookbackBars", "precision", "forceCloseAtEnd", "tradeStartIndex", "tradeEndIndex"
  ];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_BACKTEST_FIELD", "Unexpected field: " + key + ".");
  const {
    candles, stopLossDistance, takeProfitDistance, initialEquity, riskPercent,
    valuePerPriceUnit = "1", spreadPrice = "0", slippagePricePerSide = "0",
    commissionPerUnitPerSide = "0", swapPerUnitPerBar = "0",
    swingLeftBars = 2, swingRightBars = 2, minScore = 4,
    sweepLookbackBars = 20, zoneLookbackBars = 100, precision = 4,
    forceCloseAtEnd = true, tradeStartIndex = 0, tradeEndIndex
  } = input;
  if (!Array.isArray(candles) || candles.length < 6 || candles.length > 5000) fail("INVALID_FX_BACKTEST_CANDLES", "Provide 6 to 5000 dense OHLC candles.");
  for (let i = 0; i < candles.length; i++) if (!Object.hasOwn(candles, i)) fail("INVALID_FX_BACKTEST_CANDLES", "Candles cannot be sparse.");
  const stopDistance = positive(stopLossDistance, "stopLossDistance");
  const targetDistance = positive(takeProfitDistance, "takeProfitDistance");
  let equity = positive(initialEquity, "initialEquity");
  const riskRate = positive(riskPercent, "riskPercent");
  if (riskRate > 100) fail("INVALID_FX_BACKTEST_RISK", "riskPercent must not exceed 100.");
  const unitValue = positive(valuePerPriceUnit, "valuePerPriceUnit");
  const spread = nonNegative(spreadPrice, "spreadPrice");
  const slippage = nonNegative(slippagePricePerSide, "slippagePricePerSide");
  const commission = nonNegative(commissionPerUnitPerSide, "commissionPerUnitPerSide");
  const swap = finite(swapPerUnitPerBar, "swapPerUnitPerBar");
  if (typeof forceCloseAtEnd !== "boolean") fail("INVALID_FX_BACKTEST_OPTION", "forceCloseAtEnd must be boolean.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");
  if (!Number.isInteger(swingLeftBars) || swingLeftBars < 1 || swingLeftBars > 50 || !Number.isInteger(swingRightBars) || swingRightBars < 1 || swingRightBars > 50) fail("INVALID_FX_BACKTEST_WINDOW", "Swing windows must be integers from 1 to 50.");
  if (!Number.isInteger(minScore) || minScore < 1 || minScore > 9 || !Number.isInteger(sweepLookbackBars) || sweepLookbackBars < 1 || sweepLookbackBars > 5000 || !Number.isInteger(zoneLookbackBars) || zoneLookbackBars < 1 || zoneLookbackBars > 5000) fail("INVALID_FX_BACKTEST_OPTION", "Confluence score and lookback options are outside supported bounds.");

  const rows = candles.map((candle, index) => {
    if (!plain(candle)) fail("INVALID_FX_BACKTEST_CANDLE", "Each candle must be a plain object.");
    for (const key of Object.keys(candle)) if (!["open", "high", "low", "close", "timestamp"].includes(key)) fail("UNEXPECTED_FX_BACKTEST_CANDLE_FIELD", "Unexpected candle field: " + key + ".");
    const open = positive(candle.open, "candles[" + index + "].open");
    const high = positive(candle.high, "candles[" + index + "].high");
    const low = positive(candle.low, "candles[" + index + "].low");
    const close = positive(candle.close, "candles[" + index + "].close");
    if (low > open || low > close || low > high || high < open || high < close) fail("INVALID_FX_BACKTEST_OHLC", "Candle " + index + " violates low <= open/close <= high.");
    return { open, high, low, close, timestamp: candle.timestamp ?? null };
  });

  const effectiveEndIndex = tradeEndIndex ?? rows.length - 1;
  if (!Number.isInteger(tradeStartIndex) || tradeStartIndex < 0 || tradeStartIndex >= rows.length || !Number.isInteger(effectiveEndIndex) || effectiveEndIndex < tradeStartIndex || effectiveEndIndex >= rows.length) fail("INVALID_FX_BACKTEST_WINDOW", "tradeStartIndex and tradeEndIndex must define a valid inclusive candle window.");

  const trades = [];
  let position = null;
  let lastExitIndex = -1;
  let peakEquity = equity;
  let maxDrawdownPercent = 0;
  let signalCount = 0;
  const closePosition = (index, rawExit, reason, gapFill = false) => {
    const p = position;
    const exitFill = rawExit + (p.direction === "long" ? -1 : 1) * (spread / 2 + slippage);
    const grossPnl = (exitFill - p.entryFill) * (p.direction === "long" ? 1 : -1) * p.quantity * unitValue;
    const commissionCost = commission * p.quantity * 2;
    const swapCost = swap * p.quantity * p.barsHeld;
    const netPnl = grossPnl - commissionCost - swapCost;
    const netR = netPnl / p.initialRiskCash;
    const grossR = grossPnl / p.initialRiskCash;
    if (![grossPnl, commissionCost, swapCost, netPnl, netR, grossR].every(Number.isFinite)) fail("FX_BACKTEST_NUMERIC_OVERFLOW", "Trade result exceeds supported numeric range.");
    equity += netPnl;
    if (!Number.isFinite(equity) || equity <= 0) fail("FX_BACKTEST_EQUITY_EXHAUSTED", "Equity became non-positive; simulation stopped.");
    peakEquity = Math.max(peakEquity, equity);
    maxDrawdownPercent = Math.max(maxDrawdownPercent, (peakEquity - equity) / peakEquity * 100);
    trades.push(freeze({
      tradeNumber: trades.length + 1, direction: p.direction, signalIndex: p.signalIndex,
      entryIndex: p.entryIndex, exitIndex: index, entryTimestamp: rows[p.entryIndex].timestamp,
      exitTimestamp: rows[index].timestamp, signalScore: p.signalScore,
      entryPrice: round(p.entryPrice, precision), entryFill: round(p.entryFill, precision),
      stopPrice: round(p.stopPrice, precision), targetPrice: round(p.targetPrice, precision),
      exitFill: round(exitFill, precision), exitReason: reason, gapFill,
      barsHeld: p.barsHeld, quantity: round(p.quantity, precision),
      initialRiskCash: round(p.initialRiskCash, precision), grossPnl: round(grossPnl, precision),
      commissionCost: round(commissionCost, precision), swapCost: round(swapCost, precision),
      netPnl: round(netPnl, precision), grossR: round(grossR, precision), netR: round(netR, precision),
      equityAfter: round(equity, precision)
    }));
    position = null;
    lastExitIndex = index;
  };

  for (let i = Math.max(swingLeftBars + swingRightBars + 1, tradeStartIndex - 1); i <= effectiveEndIndex; i++) {
    const candle = rows[i];
    if (position) {
      position.barsHeld += 1;
      const stopHit = position.direction === "long" ? candle.low <= position.stopPrice : candle.high >= position.stopPrice;
      const targetHit = position.direction === "long" ? candle.high >= position.targetPrice : candle.low <= position.targetPrice;
      if (stopHit && targetHit) {
        // Conservative OHLC assumption: stop is assumed to execute first.
        const gap = position.direction === "long" ? candle.open < position.stopPrice : candle.open > position.stopPrice;
        closePosition(i, gap ? candle.open : position.stopPrice, "stop-loss", gap);
      } else if (stopHit) {
        const gap = position.direction === "long" ? candle.open < position.stopPrice : candle.open > position.stopPrice;
        closePosition(i, gap ? candle.open : position.stopPrice, "stop-loss", gap);
      } else if (targetHit) {
        // Do not grant favorable price improvement when a candle opens beyond target.
        closePosition(i, position.targetPrice, "take-profit", false);
      }
    }
    if (!position && i > lastExitIndex && i + 1 >= tradeStartIndex && i + 1 <= effectiveEndIndex) {
      const prefix = candles.slice(0, i + 1);
      const analysis = analyzeFxConfluence({
        candles: prefix, swingLeftBars, swingRightBars, minScore,
        sweepLookbackBars, zoneLookbackBars, precision: Math.min(precision, 8)
      });
      const direction = analysis.summary.bias === "bullish" ? "long" : analysis.summary.bias === "bearish" ? "short" : null;
      if (direction) {
        signalCount += 1;
        const entryIndex = i + 1;
        const nextOpen = rows[entryIndex].open;
        const entryFill = nextOpen + (direction === "long" ? 1 : -1) * (spread / 2 + slippage);
        const riskBudget = equity * riskRate / 100;
        const riskPerUnit = stopDistance * unitValue;
        const quantity = riskBudget / riskPerUnit;
        if (![entryFill, riskBudget, quantity].every(Number.isFinite) || quantity <= 0) fail("FX_BACKTEST_NUMERIC_OVERFLOW", "Position sizing exceeds supported numeric range.");
        position = {
          direction, signalIndex: i, entryIndex, entryPrice: nextOpen, entryFill,
          stopPrice: entryFill + (direction === "long" ? -stopDistance : stopDistance),
          targetPrice: entryFill + (direction === "long" ? targetDistance : -targetDistance),
          quantity, initialRiskCash: riskBudget,
          signalScore: direction === "long" ? analysis.bullish.score : analysis.bearish.score,
          barsHeld: 0
        };
      }
    }
  }
  if (position && forceCloseAtEnd) {
    position.barsHeld += 1;
    closePosition(effectiveEndIndex, rows[effectiveEndIndex].close, "end-of-data", false);
  }
  const netOutcomes = trades.map(trade => trade.netR);
  const grossOutcomes = trades.map(trade => trade.grossR);
  const wins = netOutcomes.filter(value => value > 0);
  const losses = netOutcomes.filter(value => value < 0);
  const grossProfitR = grossOutcomes.filter(value => value > 0).reduce((sum, value) => sum + value, 0);
  const grossLossR = -grossOutcomes.filter(value => value < 0).reduce((sum, value) => sum + value, 0);
  const positiveNetR = wins.reduce((sum, value) => sum + value, 0);
  const negativeNetR = -losses.reduce((sum, value) => sum + value, 0);
  const netR = netOutcomes.reduce((sum, value) => sum + value, 0);
  const avgWinR = wins.length ? positiveNetR / wins.length : null;
  const avgLossR = losses.length ? negativeNetR / losses.length : null;
  const summary = freeze({
    candleCount: rows.length, signalCount, tradeCount: trades.length,
    wins: wins.length, losses: losses.length, breakeven: trades.length - wins.length - losses.length,
    winRatePercent: trades.length ? round(wins.length / trades.length * 100, precision) : null,
    grossProfitR: round(grossProfitR, precision), grossLossR: round(grossLossR, precision),
    netR: round(netR, precision), expectancyR: trades.length ? round(netR / trades.length, precision) : null,
    grossProfitFactor: grossLossR > 0 ? round(grossProfitR / grossLossR, precision) : null,
    netProfitFactor: negativeNetR > 0 ? round(positiveNetR / negativeNetR, precision) : null,
    averageWinR: avgWinR === null ? null : round(avgWinR, precision),
    averageLossR: avgLossR === null ? null : round(avgLossR, precision),
    maxDrawdownPercent: round(maxDrawdownPercent, precision),
    initialEquity: round(finite(initialEquity, "initialEquity"), precision),
    finalEquity: round(equity, precision),
    openPosition: position ? freeze({ direction: position.direction, entryIndex: position.entryIndex, entryFill: round(position.entryFill, precision), barsHeld: position.barsHeld }) : null
  });
  return freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.33.0",
    method: "close-confirmed-signal-next-open-entry-event-driven-ohlc",
    assumptions: freeze({
      signalTiming: "Confluence is evaluated using candles through the completed signal candle only; entry occurs at the next candle open.",
      intrabarCollision: "If stop and target are both touched within one OHLC candle, stop-loss is assumed first.",
      gaps: "Stop gaps fill at the worse candle open; target gaps are capped at the target price.",
      costs: "Spread is half-charged on each side; slippage is charged per side; commission is charged per unit per side; swap is charged per unit per held bar.",
      sizing: "Quantity is recalculated from current equity and riskPercent for each trade using the configured stop distance and valuePerPriceUnit.",
      reentry: "At most one position is open; no same-candle re-entry after an exit; no pyramiding or opposite-signal reversal.",
      drawdown: "Maximum drawdown is measured on realized closed-trade equity; intratrade floating drawdown is not included.",
      openPosition: "When forceCloseAtEnd is false, any remaining position is reported but its unrealized PnL is excluded from finalEquity.",
      evaluationWindow: "tradeStartIndex and tradeEndIndex constrain entries and management to an inclusive candle window; prior candles remain available only as indicator warm-up context."
    }),
    configuration: freeze({
      stopLossDistance: stopDistance, takeProfitDistance: targetDistance, riskPercent: riskRate,
      valuePerPriceUnit: unitValue, spreadPrice: spread, slippagePricePerSide: slippage,
      commissionPerUnitPerSide: commission, swapPerUnitPerBar: swap,
      swingLeftBars, swingRightBars, minScore, sweepLookbackBars, zoneLookbackBars, forceCloseAtEnd,
      tradeStartIndex, tradeEndIndex: effectiveEndIndex
    }),
    summary, trades: freeze(trades),
    limitations: "Historical OHLC simulation only. Intrabar price path is unknown; stop-first is conservative but not a reconstruction of actual ticks. Maximum drawdown uses realized closed-trade equity and excludes floating intratrade drawdown. No broker-specific contract sizing, margin liquidation, financing calendars, market impact, latency, partial fills, or data-quality correction. Results depend on supplied costs, risk settings and candle timeframe; no profitability is implied. Use separate chronological out-of-sample and walk-forward validation.",
    trace: freeze(["validate-backtest-options-and-dense-ohlc", "evaluate-confluence-after-completed-candle", "enter-no-earlier-than-next-candle-open", "simulate-stop-target-and-costs", "apply-conservative-intrabar-and-gap-rules", "aggregate-net-trade-r-and-equity-drawdown", "freeze-backtest-report"])
  });
}
