import { MathFoundationError } from "./decimal.mjs";
import { backtestFxConfluence } from "./fx-confluence-backtest.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const round = (value, precision) => value === null ? null : Number(value.toFixed(precision));
const CANDIDATE_FIELDS = new Set(["id", "stopLossDistance", "takeProfitDistance", "swingLeftBars", "swingRightBars", "minScore", "sweepLookbackBars", "zoneLookbackBars"]);
const BASE_FIELDS = new Set(["stopLossDistance", "takeProfitDistance", "initialEquity", "riskPercent", "valuePerPriceUnit", "spreadPrice", "slippagePricePerSide", "commissionPerUnitPerSide", "swapPerUnitPerBar", "swingLeftBars", "swingRightBars", "minScore", "sweepLookbackBars", "zoneLookbackBars", "precision"]);

function summarize(trades, precision) {
  const values = trades.map(trade => trade.netR);
  const wins = values.filter(value => value > 0);
  const losses = values.filter(value => value < 0);
  const positiveR = wins.reduce((sum, value) => sum + value, 0);
  const negativeR = -losses.reduce((sum, value) => sum + value, 0);
  const netR = values.reduce((sum, value) => sum + value, 0);
  if (![positiveR, negativeR, netR].every(Number.isFinite)) fail("FX_VALIDATION_NUMERIC_OVERFLOW", "Aggregated out-of-sample results exceed the supported numeric range.");
  return freeze({
    tradeCount: values.length,
    wins: wins.length,
    losses: losses.length,
    breakeven: values.length - wins.length - losses.length,
    winRatePercent: values.length ? round(wins.length / values.length * 100, precision) : null,
    netR: round(netR, precision),
    expectancyR: values.length ? round(netR / values.length, precision) : null,
    netProfitFactor: negativeR > 0 ? round(positiveR / negativeR, precision) : null
  });
}

/**
 * Select confluence parameters only on each chronological in-sample window,
 * then evaluate the selected configuration on the following untouched window.
 * Prior candles are retained solely as indicator warm-up context.
 */
export function validateFxConfluenceWalkForward(input = {}) {
  if (!plain(input)) fail("INVALID_FX_VALIDATION_INPUT", "Input must be a plain object.");
  const allowed = ["candles", "initialTrainingCandles", "testCandles", "stepCandles", "windowMode", "candidates", "baseOptions", "minimumInSampleTrades", "minimumOutOfSampleTrades", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_VALIDATION_FIELD", "Unexpected field: " + key + ".");
  const {
    candles, initialTrainingCandles, testCandles, candidates, baseOptions,
    stepCandles = testCandles, windowMode = "anchored",
    minimumInSampleTrades = 3, minimumOutOfSampleTrades = 3, precision = 4
  } = input;
  if (!Array.isArray(candles) || candles.length < 20 || candles.length > 5000) fail("INVALID_FX_VALIDATION_CANDLES", "Provide 20 to 5000 chronological OHLC candles.");
  for (let i = 0; i < candles.length; i++) if (!Object.hasOwn(candles, i)) fail("INVALID_FX_VALIDATION_CANDLES", "Candles cannot be sparse.");
  if (!Number.isInteger(initialTrainingCandles) || initialTrainingCandles < 10 || initialTrainingCandles >= candles.length) fail("INVALID_FX_VALIDATION_WINDOW", "initialTrainingCandles must be at least 10 and smaller than the candle series.");
  if (!Number.isInteger(testCandles) || testCandles < 2 || testCandles >= candles.length) fail("INVALID_FX_VALIDATION_WINDOW", "testCandles must be at least 2 and smaller than the candle series.");
  if (!Number.isInteger(stepCandles) || stepCandles < testCandles || stepCandles > 5000) fail("INVALID_FX_VALIDATION_WINDOW", "stepCandles must be at least testCandles to prevent overlapping OOS windows.");
  if (!["anchored", "rolling"].includes(windowMode)) fail("INVALID_FX_VALIDATION_MODE", "windowMode must be anchored or rolling.");
  if (!Number.isInteger(minimumInSampleTrades) || minimumInSampleTrades < 1 || minimumInSampleTrades > 10000) fail("INVALID_FX_VALIDATION_MINIMUM", "minimumInSampleTrades must be from 1 to 10000.");
  if (!Number.isInteger(minimumOutOfSampleTrades) || minimumOutOfSampleTrades < 1 || minimumOutOfSampleTrades > 10000) fail("INVALID_FX_VALIDATION_MINIMUM", "minimumOutOfSampleTrades must be from 1 to 10000.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");
  if (!Array.isArray(candidates) || candidates.length < 2 || candidates.length > 20) fail("INVALID_FX_VALIDATION_CANDIDATES", "Provide 2 to 20 candidate parameter configurations.");
  for (let i = 0; i < candidates.length; i++) if (!Object.hasOwn(candidates, i)) fail("INVALID_FX_VALIDATION_CANDIDATES", "Candidates cannot be sparse.");
  if (!plain(baseOptions)) fail("INVALID_FX_VALIDATION_BASE_OPTIONS", "baseOptions must be a plain object.");
  for (const key of Object.keys(baseOptions)) if (!BASE_FIELDS.has(key)) fail("UNEXPECTED_FX_VALIDATION_BASE_FIELD", "Unexpected baseOptions field: " + key + ".");
  if (baseOptions.initialEquity === undefined || baseOptions.riskPercent === undefined) fail("INVALID_FX_VALIDATION_BASE_OPTIONS", "baseOptions.initialEquity and riskPercent are required.");

  const normalizedCandidates = candidates.map((candidate, index) => {
    if (!plain(candidate)) fail("INVALID_FX_VALIDATION_CANDIDATE", "Each candidate must be a plain object.");
    for (const key of Object.keys(candidate)) if (!CANDIDATE_FIELDS.has(key)) fail("UNEXPECTED_FX_VALIDATION_CANDIDATE_FIELD", "Unexpected candidate field: " + key + ".");
    if (candidate.id !== undefined && (typeof candidate.id !== "string" || candidate.id.trim() === "")) fail("INVALID_FX_VALIDATION_CANDIDATE", "Candidate id must be a non-empty string.");
    const config = { ...candidate };
    delete config.id;
    return { index, id: candidate.id ?? "candidate-" + (index + 1), config };
  });
  const ids = normalizedCandidates.map(candidate => candidate.id);
  if (new Set(ids).size !== ids.length) fail("DUPLICATE_FX_VALIDATION_CANDIDATE_ID", "Candidate ids must be unique.");

  const estimatedFoldCount = Math.floor((candles.length - initialTrainingCandles - testCandles) / stepCandles) + 1;
  const estimatedWorkUnits = (normalizedCandidates.length + 1) * estimatedFoldCount * candles.length * candles.length / 2;
  if (!Number.isFinite(estimatedWorkUnits) || estimatedWorkUnits > 20000000) fail("FX_VALIDATION_WORK_BUDGET_EXCEEDED", "The requested candidate/fold/candle combination exceeds the 20,000,000 estimated-work-unit safety budget. Reduce the candle count, candidate count or fold count.");

  const folds = [];
  const oosTradeResults = [];
  const inSampleTradeResults = [];
  for (let testStart = initialTrainingCandles; testStart + testCandles <= candles.length; testStart += stepCandles) {
    if (folds.length >= 100) fail("FX_VALIDATION_TOO_MANY_FOLDS", "Validation is limited to 100 folds.");
    const trainEnd = testStart - 1;
    const trainStart = windowMode === "anchored" ? 0 : Math.max(0, testStart - initialTrainingCandles);
    const testEnd = testStart + testCandles - 1;
    const ranked = [];
    for (const candidate of normalizedCandidates) {
      const options = { ...baseOptions, ...candidate.config, candles, tradeStartIndex: trainStart, tradeEndIndex: trainEnd, forceCloseAtEnd: true, precision };
      const result = backtestFxConfluence(options);
      if (result.summary.tradeCount >= minimumInSampleTrades) {
        ranked.push({ candidate, result });
      }
    }
    ranked.sort((a, b) => {
      const expectancy = b.result.summary.expectancyR - a.result.summary.expectancyR;
      if (expectancy !== 0) return expectancy;
      const net = b.result.summary.netR - a.result.summary.netR;
      if (net !== 0) return net;
      return a.result.summary.maxDrawdownPercent - b.result.summary.maxDrawdownPercent || a.candidate.index - b.candidate.index;
    });
    const selected = ranked[0] ?? null;
    if (!selected) {
      folds.push(freeze({
        fold: folds.length + 1, trainStart, trainEnd, testStart, testEnd,
        trainingMode: windowMode, status: "no-qualified-in-sample-candidate",
        eligibleCandidateCount: 0, selectedCandidate: null, inSample: null, outOfSample: null
      }));
      continue;
    }
    const oos = backtestFxConfluence({
      ...baseOptions, ...selected.candidate.config, candles,
      tradeStartIndex: testStart, tradeEndIndex: testEnd,
      forceCloseAtEnd: true, precision
    });
    const oosQualified = oos.summary.tradeCount >= minimumOutOfSampleTrades;
    inSampleTradeResults.push(...selected.result.trades.map(trade => trade.netR));
    oosTradeResults.push(...oos.trades.map(trade => trade.netR));
    folds.push(freeze({
      fold: folds.length + 1, trainStart, trainEnd, testStart, testEnd,
      trainingMode: windowMode,
      status: oosQualified ? "evaluated" : "insufficient-out-of-sample-trades",
      eligibleCandidateCount: ranked.length,
      selectedCandidate: freeze({ id: selected.candidate.id, index: selected.candidate.index, parameters: freeze({ ...selected.candidate.config }) }),
      inSample: freeze({
        tradeCount: selected.result.summary.tradeCount,
        netR: selected.result.summary.netR,
        expectancyR: selected.result.summary.expectancyR,
        winRatePercent: selected.result.summary.winRatePercent,
        maxDrawdownPercent: selected.result.summary.maxDrawdownPercent
      }),
      outOfSample: freeze({
        tradeCount: oos.summary.tradeCount,
        netR: oos.summary.netR,
        expectancyR: oos.summary.expectancyR,
        winRatePercent: oos.summary.winRatePercent,
        netProfitFactor: oos.summary.netProfitFactor,
        maxDrawdownPercent: oos.summary.maxDrawdownPercent,
        qualified: oosQualified
      })
    }));
  }
  if (folds.length < 1) fail("INSUFFICIENT_FX_VALIDATION_DATA", "The candle series does not contain one complete out-of-sample window.");
  const evaluated = folds.filter(fold => fold.outOfSample !== null);
  const qualified = evaluated.filter(fold => fold.outOfSample.qualified);
  const oosTrades = oosTradeResults.length;
  const aggregateOos = summarize(oosTradeResults.map(netR => ({ netR })), precision);
  const aggregateInSample = summarize(inSampleTradeResults.map(netR => ({ netR })), precision);
  const expectancyDegradation = aggregateInSample.expectancyR > 0 && aggregateOos.expectancyR !== null
    ? (aggregateInSample.expectancyR - aggregateOos.expectancyR) / aggregateInSample.expectancyR * 100
    : null;
  const maxOosFoldDrawdown = evaluated.reduce((max, fold) => Math.max(max, fold.outOfSample.maxDrawdownPercent), 0);
  const selectedCounts = new Map();
  for (const fold of evaluated) selectedCounts.set(fold.selectedCandidate.id, (selectedCounts.get(fold.selectedCandidate.id) ?? 0) + 1);
  const mostSelected = [...selectedCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? null;
  const positiveFolds = qualified.filter(fold => fold.outOfSample.expectancyR > 0).length;
  const positiveFoldRatePercent = qualified.length ? positiveFolds / qualified.length * 100 : null;
  const finalSummary = freeze({
    foldCount: folds.length,
    evaluatedFoldCount: evaluated.length,
    qualifiedOutOfSampleFoldCount: qualified.length,
    inSampleSelectionFailureCount: folds.length - evaluated.length,
    inSampleTradeCount: inSampleTradeResults.length,
    inSampleNetR: aggregateInSample.netR,
    inSampleExpectancyR: aggregateInSample.expectancyR,
    outOfSampleTradeCount: oosTrades,
    outOfSampleWins: aggregateOos.wins,
    outOfSampleLosses: aggregateOos.losses,
    outOfSampleWinRatePercent: aggregateOos.winRatePercent,
    outOfSampleNetProfitFactor: aggregateOos.netProfitFactor,
    outOfSampleNetR: aggregateOos.netR,
    outOfSampleExpectancyR: aggregateOos.expectancyR,
    expectancyDegradationPercent: expectancyDegradation === null ? null : round(expectancyDegradation, precision),
    maximumFoldOutOfSampleDrawdownPercent: round(maxOosFoldDrawdown, precision),
    positiveOutOfSampleFoldCount: positiveFolds,
    positiveOutOfSampleFoldRatePercent: positiveFoldRatePercent === null ? null : round(positiveFoldRatePercent, precision),
    mostFrequentlySelectedCandidate: mostSelected ? freeze({ id: mostSelected[0], foldCount: mostSelected[1], selectionRatePercent: round(mostSelected[1] / Math.max(1, evaluated.length) * 100, precision) }) : null,
    minimumOutOfSampleTrades
  });
  return freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.34.0",
    method: "anchored-or-rolling-in-sample-selection-then-next-window-oos-evaluation",
    windowMode, initialTrainingCandles, testCandles, stepCandles,
    candidateCount: normalizedCandidates.length,
    estimatedWorkUnits: Math.ceil(estimatedWorkUnits),
    baseOptions: freeze({ ...baseOptions }),
    summary: finalSummary,
    folds: freeze(folds),
    methodology: freeze({
      parameterSelection: "Each fold selects the candidate with highest in-sample net expectancy R; ties are broken by higher net R, lower realized drawdown, then original candidate order.",
      chronology: "Training ends before the OOS window begins. OOS entries are constrained to the following non-overlapping test window; earlier candles are used only for indicator warm-up. Signals are close-confirmed and enter no earlier than the next candle open.",
      rolling: "Anchored mode expands training from the first candle. Rolling mode uses the immediately preceding initialTrainingCandles as the selection window.",
      sampleQualification: "A fold is qualified only when its OOS trade count meets minimumOutOfSampleTrades. Unqualified folds remain visible and are excluded from positive-fold stability rate.",
      costs: "All candidate and OOS evaluations reuse the same explicit baseOptions cost assumptions.",
      noLeakage: "Candidate selection uses only the fold's in-sample window. No OOS result is used to select or modify that fold's candidate.",
      resourceBudget: "A conservative estimated-work-unit ceiling prevents unbounded repeated-prefix backtests from exhausting runtime resources."
    }),
    limitations: "This is a deterministic historical OHLC validation framework, not tick reconstruction or proof of future profitability. Caller must provide correctly ordered, representative candles and realistic broker costs. Candidate grids can still overfit through repeated research; reserve a final untouched holdout, limit candidate count, and account for regime shifts, data snooping, execution and financing constraints. Drawdown remains realized closed-trade drawdown from the underlying backtest.",
    trace: freeze(["validate-chronological-candles-and-candidate-grid", "construct-non-overlapping-anchored-or-rolling-folds", "rank-candidates-only-on-in-sample-net-expectancy", "lock-selected-candidate-per-fold", "evaluate-next-window-out-of-sample", "aggregate-fold-stability-and-selection-frequency", "freeze-validation-report"])
  });
}
