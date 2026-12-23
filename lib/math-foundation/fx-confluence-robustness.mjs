import { MathFoundationError } from "./decimal.mjs";
import { backtestFxConfluence } from "./fx-confluence-backtest.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const round = (value, precision) => value === null ? null : Number(value.toFixed(precision));
const PARAMETER_FIELDS = new Set(["stopLossDistance", "takeProfitDistance", "swingLeftBars", "swingRightBars", "minScore", "sweepLookbackBars", "zoneLookbackBars"]);
const BASE_FIELDS = new Set(["initialEquity", "riskPercent", "valuePerPriceUnit", "spreadPrice", "slippagePricePerSide", "commissionPerUnitPerSide", "swapPerUnitPerBar", "precision"]);

function validateCandles(candles, field, minimum) {
  if (!Array.isArray(candles) || candles.length < minimum) fail("INVALID_FX_ROBUSTNESS_CANDLES", field + " must contain at least " + minimum + " candles.");
  for (let i = 0; i < candles.length; i++) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_FX_ROBUSTNESS_CANDLES", field + " cannot be sparse.");
    if (!plain(candles[i])) fail("INVALID_FX_ROBUSTNESS_CANDLE", field + "[" + i + "] must be a plain OHLC object.");
  }
}

function timestampValue(value, field) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  fail("INVALID_FX_ROBUSTNESS_TIMESTAMP", field + " timestamps must be finite numbers or parseable date strings.");
}

function validateChronology(candles) {
  const hasTimestamp = candles.map(candle => candle.timestamp !== undefined && candle.timestamp !== null);
  if (hasTimestamp.some(Boolean) && !hasTimestamp.every(Boolean)) fail("INVALID_FX_ROBUSTNESS_TIMESTAMP", "Timestamps must be supplied for every candle or omitted from every candle.");
  if (!hasTimestamp[0]) return;
  let previous = timestampValue(candles[0].timestamp, "candles[0]");
  for (let i = 1; i < candles.length; i++) {
    const current = timestampValue(candles[i].timestamp, "candles[" + i + "]");
    if (current <= previous) fail("NON_CHRONOLOGICAL_FX_ROBUSTNESS_CANDLES", "Candle timestamps must be strictly increasing across development and holdout data.");
    previous = current;
  }
}

function validateParameters(value, field) {
  if (!plain(value)) fail("INVALID_FX_ROBUSTNESS_PARAMETERS", field + " must be a plain object.");
  for (const key of Object.keys(value)) if (!PARAMETER_FIELDS.has(key)) fail("UNEXPECTED_FX_ROBUSTNESS_PARAMETER", "Unexpected " + field + " field: " + key + ".");
  if (value.stopLossDistance === undefined || value.takeProfitDistance === undefined) fail("INVALID_FX_ROBUSTNESS_PARAMETERS", field + " requires stopLossDistance and takeProfitDistance.");
  return { ...value };
}

function summarize(result, precision) {
  const summary = result.summary;
  return freeze({
    tradeCount: summary.tradeCount,
    wins: summary.wins,
    losses: summary.losses,
    winRatePercent: summary.winRatePercent,
    netR: round(summary.netR, precision),
    expectancyR: round(summary.expectancyR, precision),
    netProfitFactor: summary.netProfitFactor,
    maxDrawdownPercent: summary.maxDrawdownPercent,
    finalEquity: summary.finalEquity
  });
}

/**
 * Evaluate a frozen strategy configuration against a final chronological holdout.
 * Neighboring parameter configurations are evaluated on development data only.
 * Holdout outcomes never rank, alter, or select configurations.
 */
export function evaluateFxConfluenceRobustness(input = {}) {
  if (!plain(input)) fail("INVALID_FX_ROBUSTNESS_INPUT", "Input must be a plain object.");
  const allowed = ["developmentCandles", "holdoutCandles", "selectedParameters", "sensitivityCandidates", "baseOptions", "minimumDevelopmentTrades", "minimumHoldoutTrades", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_ROBUSTNESS_FIELD", "Unexpected field: " + key + ".");
  const {
    developmentCandles, holdoutCandles, selectedParameters, sensitivityCandidates = [],
    baseOptions, minimumDevelopmentTrades = 10, minimumHoldoutTrades = 10, precision = 4
  } = input;
  validateCandles(developmentCandles, "developmentCandles", 20);
  validateCandles(holdoutCandles, "holdoutCandles", 6);
  if (developmentCandles.length + holdoutCandles.length > 5000) fail("INVALID_FX_ROBUSTNESS_CANDLES", "Combined development and holdout data cannot exceed 5000 candles.");
  validateChronology([...developmentCandles, ...holdoutCandles]);
  if (!plain(baseOptions)) fail("INVALID_FX_ROBUSTNESS_BASE_OPTIONS", "baseOptions must be a plain object.");
  for (const key of Object.keys(baseOptions)) if (!BASE_FIELDS.has(key)) fail("UNEXPECTED_FX_ROBUSTNESS_BASE_FIELD", "Unexpected baseOptions field: " + key + ".");
  if (baseOptions.initialEquity === undefined || baseOptions.riskPercent === undefined) fail("INVALID_FX_ROBUSTNESS_BASE_OPTIONS", "baseOptions.initialEquity and riskPercent are required.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");
  if (!Number.isInteger(minimumDevelopmentTrades) || minimumDevelopmentTrades < 1 || minimumDevelopmentTrades > 10000 ||
      !Number.isInteger(minimumHoldoutTrades) || minimumHoldoutTrades < 1 || minimumHoldoutTrades > 10000) {
    fail("INVALID_FX_ROBUSTNESS_MINIMUM", "Trade qualification minimums must be integers from 1 to 10000.");
  }
  if (!Array.isArray(sensitivityCandidates) || sensitivityCandidates.length > 11) fail("INVALID_FX_ROBUSTNESS_SENSITIVITY", "Provide at most 11 neighboring sensitivity candidates.");
  for (let i = 0; i < sensitivityCandidates.length; i++) if (!Object.hasOwn(sensitivityCandidates, i)) fail("INVALID_FX_ROBUSTNESS_SENSITIVITY", "Sensitivity candidates cannot be sparse.");

  const selected = validateParameters(selectedParameters, "selectedParameters");
  const candidates = [selected, ...sensitivityCandidates.map((candidate, index) => validateParameters(candidate, "sensitivityCandidates[" + index + "]"))];
  const signatures = candidates.map(candidate => JSON.stringify(Object.keys(candidate).sort().map(key => [key, candidate[key]])));
  if (new Set(signatures).size !== signatures.length) fail("DUPLICATE_FX_ROBUSTNESS_CANDIDATE", "Selected and neighboring parameter configurations must be unique.");

  const developmentRuns = candidates.map((parameters, index) => {
    const result = backtestFxConfluence({
      ...baseOptions, ...parameters, candles: developmentCandles,
      precision, tradeStartIndex: 0, tradeEndIndex: developmentCandles.length - 1, forceCloseAtEnd: true
    });
    return freeze({
      id: index === 0 ? "selected" : "neighbor-" + index,
      parameters: freeze({ ...parameters }),
      metrics: summarize(result, precision),
      qualified: result.summary.tradeCount >= minimumDevelopmentTrades
    });
  });
  const qualifiedRuns = developmentRuns.filter(run => run.qualified);
  const positiveRuns = qualifiedRuns.filter(run => run.metrics.expectancyR > 0);
  const expectancyValues = qualifiedRuns.map(run => run.metrics.expectancyR);
  const sensitivity = freeze({
    candidateCount: developmentRuns.length,
    qualifiedCandidateCount: qualifiedRuns.length,
    positiveExpectancyCandidateCount: positiveRuns.length,
    positiveExpectancyRatePercent: qualifiedRuns.length ? round(positiveRuns.length / qualifiedRuns.length * 100, precision) : null,
    minimumQualifiedExpectancyR: expectancyValues.length ? round(Math.min(...expectancyValues), precision) : null,
    maximumQualifiedExpectancyR: expectancyValues.length ? round(Math.max(...expectancyValues), precision) : null,
    selectedConfigurationQualified: developmentRuns[0].qualified,
    selectedConfigurationPositive: developmentRuns[0].qualified ? developmentRuns[0].metrics.expectancyR > 0 : null,
    candidates: freeze(developmentRuns)
  });

  const combinedCandles = [...developmentCandles, ...holdoutCandles];
  const holdoutResult = backtestFxConfluence({
    ...baseOptions, ...selected, candles: combinedCandles, precision,
    tradeStartIndex: developmentCandles.length, tradeEndIndex: combinedCandles.length - 1,
    forceCloseAtEnd: true
  });
  const holdoutQualified = holdoutResult.summary.tradeCount >= minimumHoldoutTrades;
  return freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.35.0",
    method: "frozen-configuration-final-chronological-holdout-with-development-only-sensitivity",
    developmentCandleCount: developmentCandles.length,
    holdoutCandleCount: holdoutCandles.length,
    selectedParameters: freeze(selected),
    minimumDevelopmentTrades,
    minimumHoldoutTrades,
    sensitivity,
    finalHoldout: freeze({
      status: holdoutQualified ? "qualified" : "insufficient-trades",
      qualified: holdoutQualified,
      metrics: summarize(holdoutResult, precision),
      trades: holdoutResult.trades
    }),
    methodology: freeze({
      separation: "Development candles are used for sensitivity diagnostics only. The final holdout is strictly later and is evaluated once with the caller-supplied frozen selectedParameters.",
      noRetuning: "Holdout outcomes do not rank candidates, modify thresholds, select parameters, or feed back into development sensitivity metrics.",
      sensitivity: "The selected configuration and neighboring configurations are compared on development data only. Positive expectancy across neighbors is a stability diagnostic, not proof of robustness.",
      qualification: "Trade-count minimums are explicit. Unqualified samples remain visible but are not described as validated.",
      chronology: "When timestamps are supplied, every candle must have one and timestamps must increase strictly across the development/holdout boundary. OHLC validity is enforced by the backtest engine.",
      costs: "Development and holdout simulations reuse identical explicit baseOptions execution-cost and risk assumptions."
    }),
    limitations: "This is an OHLC-based historical diagnostic, not tick-level execution replay or a profitability guarantee. Holdout validity depends on the data genuinely remaining untouched during research, representative market coverage, realistic costs, and no repeated holdout-driven changes. Drawdown is realized closed-trade drawdown and excludes floating intratrade exposure. Regime-specific claims and confidence intervals are intentionally omitted until adequate independent samples and a defensible regime definition are supplied.",
    trace: freeze([
      "validate-development-and-holdout-data-boundaries",
      "validate-strict-chronology-and-frozen-parameters",
      "run-neighbor-sensitivity-only-on-development-data",
      "run-frozen-selected-configuration-on-final-holdout",
      "qualify-results-by-explicit-trade-count-minimums",
      "freeze-robustness-report"
    ])
  });
}
