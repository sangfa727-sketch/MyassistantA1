import { MathFoundationError } from "./decimal.mjs";
import { backtestFxConfluence } from "./fx-confluence-backtest.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);

/**
 * Replay a strictly chronological prospective/paper-trading candle window with
 * caller-frozen strategy parameters and explicit execution assumptions.
 * This is a deterministic OHLC paper simulation, not a broker-connected feed.
 */
export function evaluateFxForwardValidation(input = {}) {
  if (!plain(input)) fail("INVALID_FX_FORWARD_INPUT", "Input must be a plain object.");
  const allowed = ["warmupCandles", "forwardCandles", "frozenParameters", "executionOptions", "minimumForwardTrades", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_FORWARD_FIELD", "Unexpected field: " + key + ".");
  const {
    warmupCandles, forwardCandles, frozenParameters, executionOptions,
    minimumForwardTrades = 20, precision = 4
  } = input;
  if (!Array.isArray(warmupCandles) || warmupCandles.length < 6 || warmupCandles.length > 4994) fail("INVALID_FX_FORWARD_WARMUP", "Provide 6 to 4994 warmup candles.");
  if (!Array.isArray(forwardCandles) || forwardCandles.length < 1 || warmupCandles.length + forwardCandles.length > 5000) fail("INVALID_FX_FORWARD_CANDLES", "Provide at least one forward candle; combined history cannot exceed 5000.");
  for (const [name, candles] of [["warmupCandles", warmupCandles], ["forwardCandles", forwardCandles]]) {
    for (let i = 0; i < candles.length; i += 1) {
      if (!Object.hasOwn(candles, i)) fail("INVALID_FX_FORWARD_CANDLES", name + " cannot be sparse.");
      if (!plain(candles[i])) fail("INVALID_FX_FORWARD_CANDLE", name + " must contain plain OHLC candle objects.");
    }
  }
  if (!plain(frozenParameters)) fail("INVALID_FX_FORWARD_PARAMETERS", "frozenParameters must be a plain object.");
  if (!plain(executionOptions)) fail("INVALID_FX_FORWARD_EXECUTION", "executionOptions must be a plain object.");
  const protectedFields = new Set(["candles", "tradeStartIndex", "tradeEndIndex", "forceCloseAtEnd", "precision"]);
  const strategyFields = new Set(["stopLossDistance", "takeProfitDistance", "swingLeftBars", "swingRightBars", "minScore", "sweepLookbackBars", "zoneLookbackBars"]);
  const executionFields = new Set(["initialEquity", "riskPercent", "valuePerPriceUnit", "spreadPrice", "slippagePricePerSide", "commissionPerUnitPerSide", "swapPerUnitPerBar"]);
  for (const [name, object] of [["frozenParameters", frozenParameters], ["executionOptions", executionOptions]]) {
    for (const key of Object.keys(object)) {
      if (protectedFields.has(key)) fail("PROTECTED_FX_FORWARD_OPTION", name + " cannot override " + key + ".");
    }
  }
  for (const key of Object.keys(frozenParameters)) if (!strategyFields.has(key)) fail("UNEXPECTED_FX_FORWARD_PARAMETER", "Unsupported frozen strategy parameter: " + key + ".");
  for (const key of Object.keys(executionOptions)) if (!executionFields.has(key)) fail("UNEXPECTED_FX_FORWARD_EXECUTION_OPTION", "Unsupported execution option: " + key + ".");
  if (!Number.isInteger(minimumForwardTrades) || minimumForwardTrades < 1 || minimumForwardTrades > 10000) fail("INVALID_FX_FORWARD_MINIMUM", "minimumForwardTrades must be an integer from 1 to 10000.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");

  const combined = [...warmupCandles, ...forwardCandles];
  let previous = -Infinity;
  const hasTimestamp = combined.some(candle => candle.timestamp !== undefined && candle.timestamp !== null);
  if (hasTimestamp) {
    for (const candle of combined) {
      const value = candle.timestamp;
      const current = typeof value === "number" && Number.isFinite(value) ? value :
        typeof value === "string" && value.trim() !== "" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;
      if (!Number.isFinite(current)) fail("INVALID_FX_FORWARD_TIMESTAMP", "If timestamps are supplied, every candle must have a finite numeric or parseable date timestamp.");
      if (current <= previous) fail("NON_CHRONOLOGICAL_FX_FORWARD_CANDLES", "Warmup and forward candle timestamps must increase strictly.");
      previous = current;
    }
  }
  const report = backtestFxConfluence({
    ...executionOptions,
    ...frozenParameters,
    candles: combined,
    precision,
    tradeStartIndex: warmupCandles.length,
    tradeEndIndex: combined.length - 1,
    forceCloseAtEnd: true
  });
  const trades = report.trades.map(trade => freeze({ ...trade }));
  const events = [];
  for (let index = warmupCandles.length; index < combined.length; index += 1) {
    const entered = trades.filter(trade => trade.entryIndex === index);
    const exited = trades.filter(trade => trade.exitIndex === index);
    for (const trade of entered) events.push(freeze({
      type: "paper-trade-opened", candleIndex: index, timestamp: combined[index].timestamp ?? null,
      tradeNumber: trade.tradeNumber, direction: trade.direction, entryFill: trade.entryFill
    }));
    events.push(freeze({
      type: "forward-candle-closed", candleIndex: index, timestamp: combined[index].timestamp ?? null
    }));
    for (const trade of exited) events.push(freeze({
      type: "paper-trade-closed", candleIndex: index, timestamp: combined[index].timestamp ?? null,
      tradeNumber: trade.tradeNumber, exitReason: trade.exitReason, netPnl: trade.netPnl, netR: trade.netR,
      equityAfter: trade.equityAfter
    }));
  }
  const qualified = trades.length >= minimumForwardTrades;
  return freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.38.0",
    method: "frozen-parameter-chronological-forward-ohlc-paper-replay",
    status: qualified ? "sample-qualified" : "insufficient-forward-trades",
    sampleQualified: qualified,
    minimumForwardTrades,
    warmupCandleCount: warmupCandles.length,
    forwardCandleCount: forwardCandles.length,
    forwardStartIndex: warmupCandles.length,
    forwardEndIndex: combined.length - 1,
    frozenParameters: freeze({ ...frozenParameters }),
    executionAssumptions: freeze({ ...executionOptions }),
    summary: report.summary,
    trades: freeze(trades),
    events: freeze(events),
    methodology: freeze({
      parameterPolicy: "frozenParameters are applied unchanged; this evaluator performs no optimization, selection, or retuning.",
      chronology: hasTimestamp ? "strictly-increasing-timestamps" : "caller-array-order",
      signalAndEntry: "Signals use completed candles only; entries occur no earlier than the next candle open.",
      costsAndSizing: "Spread, slippage, commission, swap, initial equity, risk sizing, and strategy parameters must be supplied explicitly through executionOptions/frozenParameters.",
      lifecycle: "One position at a time; OHLC stop/target ambiguity and gap handling follow the underlying backtest's conservative documented rules.",
      sampleGate: "sample-qualified indicates only that the configured trade-count minimum was reached; it is not evidence of profitability or statistical robustness."
    }),
    limitations: "Deterministic historical replay of a designated forward window, not a live broker-connected paper account or tick-level execution feed. OHLC cannot reconstruct intrabar paths; fills, spread, slippage, commission, swap, liquidity, latency, and margin behavior may differ from a broker. Drawdown is realized closed-trade drawdown and excludes floating intratrade exposure. No profitability guarantee. Keep parameters frozen throughout the prospective observation period and report any operational changes separately.",
    trace: freeze([
      "validate-frozen-configuration-and-chronological-boundary",
      "retain-warmup-history-without-trading-before-forward-start",
      "replay-forward-candles-with-explicit-cost-and-risk-assumptions",
      "record-paper-entry-candle-close-and-exit-events",
      "apply-minimum-forward-sample-qualification",
      "freeze-forward-validation-report"
    ])
  });
}
