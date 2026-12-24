import { MathFoundationError } from "./decimal.mjs";
import { backtestFxConfluence } from "./fx-confluence-backtest.mjs";
import { classifyFxMarketRegime } from "./fx-market-regime.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const round = (value, precision) => value === null ? null : Number(value.toFixed(precision));

function validateChronology(candles) {
  const hasTimestamp = candles.some(candle => candle.timestamp !== undefined && candle.timestamp !== null);
  if (!hasTimestamp) return "caller-array-order";
  let previous = -Infinity;
  for (let i = 0; i < candles.length; i += 1) {
    const value = candles[i].timestamp;
    const current = typeof value === "number" && Number.isFinite(value) ? value :
      typeof value === "string" && value.trim() !== "" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;
    if (!Number.isFinite(current)) fail("INVALID_FX_REGIME_OOS_TIMESTAMP", "When timestamps are used, every candle must have a finite numeric or parseable date timestamp.");
    if (current <= previous) fail("NON_CHRONOLOGICAL_FX_REGIME_OOS_CANDLES", "Candle timestamps must increase strictly across development and holdout data.");
    previous = current;
  }
  return "strictly-increasing-timestamps";
}

function summarizeTrades(trades, initialEquity, minimumTrades, precision) {
  const netRValues = trades.map(trade => trade.netR);
  const wins = netRValues.filter(value => value > 0);
  const losses = netRValues.filter(value => value < 0);
  const grossWins = trades.filter(trade => trade.netPnl > 0).reduce((sum, trade) => sum + trade.netPnl, 0);
  const grossLosses = -trades.filter(trade => trade.netPnl < 0).reduce((sum, trade) => sum + trade.netPnl, 0);
  let equity = Number(initialEquity);
  let peak = equity;
  let maxDrawdownPercent = 0;
  for (const trade of trades) {
    equity += trade.netPnl;
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdownPercent = Math.max(maxDrawdownPercent, (peak - equity) / peak * 100);
  }
  const netR = netRValues.reduce((sum, value) => sum + value, 0);
  const qualified = trades.length >= minimumTrades;
  return freeze({
    tradeCount: trades.length,
    minimumTrades,
    qualified,
    status: qualified ? "qualified" : "insufficient-trades",
    wins: wins.length,
    losses: losses.length,
    breakeven: trades.length - wins.length - losses.length,
    winRatePercent: trades.length ? round(wins.length / trades.length * 100, precision) : null,
    netR: round(netR, precision),
    expectancyR: trades.length ? round(netR / trades.length, precision) : null,
    netProfitFactor: grossLosses > 0 ? round(grossWins / grossLosses, precision) : null,
    maxDrawdownPercent: round(maxDrawdownPercent, precision),
    netPnl: round(trades.reduce((sum, trade) => sum + trade.netPnl, 0), precision),
    drawdownBasis: "realized-closed-trade-equity; floating-intratrade-drawdown-excluded"
  });
}

/**
 * Attribute frozen-configuration holdout trades to regimes observed at each
 * signal close. Each label is calculated from the candle prefix ending at that
 * signal, never from later holdout candles.
 */
export function evaluateFxRegimeConditionalOos(input = {}) {
  if (!plain(input)) fail("INVALID_FX_REGIME_OOS_INPUT", "Input must be a plain object.");
  const allowed = [
    "developmentCandles", "holdoutCandles", "selectedParameters", "baseOptions",
    "regimeOptions", "minimumOverallTrades", "minimumRegimeTrades", "precision"
  ];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_REGIME_OOS_FIELD", "Unexpected field: " + key + ".");
  const {
    developmentCandles, holdoutCandles, selectedParameters, baseOptions,
    regimeOptions = {}, minimumOverallTrades = 10, minimumRegimeTrades = 5, precision = 4
  } = input;
  if (!Array.isArray(developmentCandles) || developmentCandles.length < 6 || developmentCandles.length > 4994) fail("INVALID_FX_REGIME_OOS_CANDLES", "Provide 6 to 4994 development candles.");
  if (!Array.isArray(holdoutCandles) || holdoutCandles.length < 6 || developmentCandles.length + holdoutCandles.length > 5000) fail("INVALID_FX_REGIME_OOS_CANDLES", "Provide 6 or more holdout candles; combined history cannot exceed 5000.");
  for (const [name, candles] of [["developmentCandles", developmentCandles], ["holdoutCandles", holdoutCandles]]) {
    for (let i = 0; i < candles.length; i += 1) {
      if (!Object.hasOwn(candles, i)) fail("INVALID_FX_REGIME_OOS_CANDLES", name + " cannot be sparse.");
      if (!plain(candles[i])) fail("INVALID_FX_REGIME_OOS_CANDLE", name + " must contain plain OHLC candle objects.");
    }
  }
  if (!plain(selectedParameters)) fail("INVALID_FX_REGIME_OOS_PARAMETERS", "selectedParameters must be a plain object.");
  if (!plain(baseOptions)) fail("INVALID_FX_REGIME_OOS_BASE_OPTIONS", "baseOptions must be a plain object.");
  if (!plain(regimeOptions)) fail("INVALID_FX_REGIME_OOS_OPTIONS", "regimeOptions must be a plain object.");
  for (const key of Object.keys(regimeOptions)) if (!["adxPeriod", "atrPeriod", "weakTrendThreshold", "strongTrendThreshold", "expansionThreshold", "contractionThreshold"].includes(key)) fail("UNEXPECTED_FX_REGIME_OOS_OPTION", "Unexpected regime option: " + key + ".");
  if (!Number.isInteger(minimumOverallTrades) || minimumOverallTrades < 1 || minimumOverallTrades > 10000 ||
      !Number.isInteger(minimumRegimeTrades) || minimumRegimeTrades < 1 || minimumRegimeTrades > 10000) fail("INVALID_FX_REGIME_OOS_MINIMUM", "Trade minimums must be integers from 1 to 10000.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");
  const combinedCandles = [...developmentCandles, ...holdoutCandles];
  const chronology = validateChronology(combinedCandles);
  const requiredWarmup = Math.max((regimeOptions.adxPeriod ?? 14) * 2, (regimeOptions.atrPeriod ?? 14) + 1);
  if (developmentCandles.length < requiredWarmup) fail("INSUFFICIENT_FX_REGIME_WARMUP", "Development history is too short for the selected ADX/ATR regime settings.");
  // Validate regime periods and thresholds even when the holdout produces no trades.
  classifyFxMarketRegime({
    candles: developmentCandles.map(({ high, low, close, timestamp }) => ({ high, low, close, ...(timestamp === undefined ? {} : { timestamp }) })),
    ...regimeOptions
  });

  const backtest = backtestFxConfluence({
    ...baseOptions, ...selectedParameters, candles: combinedCandles, precision,
    tradeStartIndex: developmentCandles.length,
    tradeEndIndex: combinedCandles.length - 1,
    forceCloseAtEnd: true
  });
  const regimeCache = new Map();
  const attributedTrades = backtest.trades.map(trade => {
    const signalIndex = trade.signalIndex;
    if (!Number.isInteger(signalIndex) || signalIndex < 0 || signalIndex >= combinedCandles.length) fail("INVALID_FX_REGIME_OOS_TRACE", "Backtest returned an invalid signal index.");
    if (!regimeCache.has(signalIndex)) {
      const prefix = combinedCandles.slice(0, signalIndex + 1).map(({ high, low, close, timestamp }) => ({ high, low, close, ...(timestamp === undefined ? {} : { timestamp }) }));
      regimeCache.set(signalIndex, classifyFxMarketRegime({ candles: prefix, ...regimeOptions }));
    }
    const regime = regimeCache.get(signalIndex);
    return freeze({
      ...trade,
      signalRegime: regime.marketRegime,
      signalVolatility: regime.volatility.state,
      signalCombinedRegime: regime.combinedRegime,
      regimeObservedThroughIndex: signalIndex
    });
  });

  const marketNames = ["ranging", "transition", "trending-bullish", "trending-bearish"];
  const volatilityNames = ["expanding", "contracting", "stable", "insufficient-baseline"];
  const marketRegimes = Object.fromEntries(marketNames.map(name => {
    const trades = attributedTrades.filter(trade => trade.signalRegime === name);
    return [name, summarizeTrades(trades, baseOptions.initialEquity, minimumRegimeTrades, precision)];
  }));
  const volatilityRegimes = Object.fromEntries(volatilityNames.map(name => {
    const trades = attributedTrades.filter(trade => trade.signalVolatility === name);
    return [name, summarizeTrades(trades, baseOptions.initialEquity, minimumRegimeTrades, precision)];
  }));
  const combinedNames = marketNames.flatMap(market => volatilityNames.map(volatility => market + "-" + volatility));
  const combinedRegimes = Object.fromEntries(combinedNames.map(name => {
    const trades = attributedTrades.filter(trade => trade.signalCombinedRegime === name);
    return [name, summarizeTrades(trades, baseOptions.initialEquity, minimumRegimeTrades, precision)];
  }));
  const overall = summarizeTrades(attributedTrades, baseOptions.initialEquity, minimumOverallTrades, precision);

  return freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.37.0",
    method: "frozen-configuration-holdout-trades-attributed-to-point-in-time-adx-atr-regimes",
    developmentCandleCount: developmentCandles.length,
    holdoutCandleCount: holdoutCandles.length,
    selectedParameters: freeze({ ...selectedParameters }),
    overall,
    byMarketRegime: freeze(marketRegimes),
    byVolatilityRegime: freeze(volatilityRegimes),
    byCombinedRegime: freeze(combinedRegimes),
    trades: freeze(attributedTrades),
    methodology: freeze({
      strategy: "Caller-supplied selectedParameters are frozen; no parameter selection or retuning is performed on holdout data.",
      pointInTime: "Each trade is attributed using only candles through its signal close. The entry is on the next candle open; future candles are never used to label the signal regime.",
      boundary: "Signals may form on the final development candle and enter at the first holdout open. All reported trades are constrained to the holdout entry/management window.",
      qualification: "Overall and per-regime sample minimums are explicit. Under-sampled regimes remain visible as insufficient-trades and must not be interpreted as evidence.",
      costs: "The same explicit backtest execution-cost, sizing, and risk assumptions are applied to the holdout.",
      chronology: chronology
    }),
    limitations: "Historical OHLC diagnostic only; not tick-level execution replay, a forecast, trade signal, or profitability guarantee. Regime thresholds are heuristics and may not transfer across pairs/timeframes. Per-regime metrics are descriptive and vulnerable to small-sample noise and multiple comparisons. Drawdown is realized closed-trade drawdown; floating intratrade exposure is excluded. Do not retune against this holdout and continue to reserve forward paper-trading validation.",
    trace: freeze([
      "validate-development-holdout-boundaries-and-point-in-time-order",
      "run-frozen-configuration-on-holdout-with-development-warmup",
      "classify-each-signal-using-only-its-candle-prefix",
      "attribute-holdout-trades-to-independent-regime-dimensions",
      "qualify-overall-and-regime-samples",
      "freeze-regime-conditional-oos-report"
    ])
  });
}
