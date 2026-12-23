import { MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const finite = (value, field) => {
  if (!(typeof value === "number" && Number.isFinite(value) || typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))) fail("INVALID_WALK_FORWARD_VALUE", field + " must be a finite number.");
  return Number(value);
};
const summarize = values => {
  const netR = values.reduce((sum, value) => sum + value, 0);
  const wins = values.filter(value => value > 0);
  const losses = values.filter(value => value < 0);
  const grossProfitR = wins.reduce((sum, value) => sum + value, 0);
  const grossLossR = -losses.reduce((sum, value) => sum + value, 0);
  if (![netR, grossProfitR, grossLossR].every(Number.isFinite)) fail("WALK_FORWARD_NUMERIC_OVERFLOW", "Aggregated R results exceed the supported numeric range.");
  const profitFactor = grossLossR === 0 ? null : grossProfitR / grossLossR;
  if (profitFactor !== null && !Number.isFinite(profitFactor)) fail("WALK_FORWARD_NUMERIC_OVERFLOW", "Profit factor exceeds the supported numeric range.");
  return { tradeCount: values.length, netR, grossProfitR, grossLossR, profitFactor, expectancyR: netR / values.length, winRatePercent: wins.length / values.length * 100 };
};
const round = (value, precision) => value === null ? null : Number(value.toFixed(precision));

/** Evaluate sequential in-sample / out-of-sample strategy folds. Returns are net R per closed trade. */
export function evaluateWalkForwardStrategy(input = {}) {
  if (!plain(input)) fail("INVALID_WALK_FORWARD_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) if (!["folds", "minimumOutOfSampleTrades", "precision"].includes(key)) fail("UNEXPECTED_WALK_FORWARD_FIELD", "Unexpected field: " + key + ".");
  const { folds } = input;
  const minimum = input.minimumOutOfSampleTrades ?? 1;
  const precision = input.precision ?? 4;
  if (!Array.isArray(folds) || folds.length < 2 || folds.length > 100) fail("INVALID_WALK_FORWARD_FOLDS", "Provide 2 to 100 chronological walk-forward folds.");
  if (!Number.isInteger(minimum) || minimum < 1 || minimum > 10000) fail("INVALID_WALK_FORWARD_MINIMUM", "minimumOutOfSampleTrades must be an integer from 1 to 10000.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");
  for (let index = 0; index < folds.length; index += 1) if (!Object.hasOwn(folds, index)) fail("INVALID_WALK_FORWARD_FOLDS", "folds cannot contain sparse entries.");
  const normalized = folds.map((fold, index) => {
    if (!plain(fold)) fail("INVALID_WALK_FORWARD_FOLD", "Each fold must be a dense plain object.");
    for (const key of Object.keys(fold)) if (!["inSampleReturnsR", "outOfSampleReturnsR"].includes(key)) fail("UNEXPECTED_WALK_FORWARD_FOLD_FIELD", "Unexpected fold field: " + key + ".");
    for (const key of ["inSampleReturnsR", "outOfSampleReturnsR"]) {
      const series = fold[key];
      if (!Array.isArray(series) || series.length < 1 || series.length > 10000) fail("INVALID_WALK_FORWARD_SERIES", key + " must contain 1 to 10000 net R outcomes.");
      for (let i = 0; i < series.length; i += 1) if (!Object.hasOwn(series, i)) fail("INVALID_WALK_FORWARD_SERIES", key + " cannot contain sparse entries.");
    }
    if (fold.outOfSampleReturnsR.length < minimum) fail("INSUFFICIENT_OUT_OF_SAMPLE_TRADES", "Each fold must meet minimumOutOfSampleTrades.");
    return { inSample: summarize(fold.inSampleReturnsR.map((v, i) => finite(v, `folds[${index}].inSampleReturnsR[${i}]`))), outOfSample: summarize(fold.outOfSampleReturnsR.map((v, i) => finite(v, `folds[${index}].outOfSampleReturnsR[${i}]`))) };
  });
  const totalIn = normalized.reduce((s, f) => s + f.inSample.tradeCount, 0);
  const totalOut = normalized.reduce((s, f) => s + f.outOfSample.tradeCount, 0);
  const inNet = normalized.reduce((s, f) => s + f.inSample.netR, 0);
  const outNet = normalized.reduce((s, f) => s + f.outOfSample.netR, 0);
  if (![inNet, outNet].every(Number.isFinite)) fail("WALK_FORWARD_NUMERIC_OVERFLOW", "Aggregate in-sample or out-of-sample R exceeds the supported numeric range.");
  if (![inNet, outNet].every(Number.isFinite)) fail("WALK_FORWARD_NUMERIC_OVERFLOW", "Aggregate in-sample or out-of-sample R exceeds the supported numeric range.");
  const inExpectancy = inNet / totalIn;
  const outExpectancy = outNet / totalOut;
  const positiveFolds = normalized.filter(f => f.outOfSample.expectancyR > 0).length;
  const degradation = inExpectancy <= 0 ? null : (inExpectancy - outExpectancy) / inExpectancy * 100;
  const result = {
    ok: true,
    method: "chronological-walk-forward-net-r-fold-analysis",
    foldCount: normalized.length,
    inSample: { tradeCount: totalIn, netR: round(inNet, precision), expectancyR: round(inExpectancy, precision) },
    outOfSample: { tradeCount: totalOut, netR: round(outNet, precision), expectancyR: round(outExpectancy, precision), positiveFoldCount: positiveFolds, positiveFoldRatePercent: round(positiveFolds / normalized.length * 100, precision) },
    expectancyDegradationPercent: degradation === null ? null : round(degradation, precision),
    folds: normalized.map((f, index) => ({ index: index + 1, inSample: Object.fromEntries(Object.entries(f.inSample).map(([k, v]) => [k, k === "tradeCount" ? v : round(v, precision)])), outOfSample: Object.fromEntries(Object.entries(f.outOfSample).map(([k, v]) => [k, k === "tradeCount" ? v : round(v, precision)])) })),
    interpretation: "Chronological out-of-sample diagnostic only. Folds must be constructed without look-ahead or leakage, with parameter selection confined to each in-sample window. Results do not establish future profitability; account separately for costs, data snooping, regime shifts and execution constraints.",
    trace: Object.freeze(["validate-chronological-fold-series", "measure-in-sample-and-out-of-sample-net-r", "aggregate-out-of-sample-fold-stability", "compare-in-sample-to-out-of-sample-expectancy"])
  };
  for (const key of ["inSample", "outOfSample"]) Object.freeze(result[key]);
  result.folds.forEach(f => { Object.freeze(f.inSample); Object.freeze(f.outOfSample); Object.freeze(f); });
  Object.freeze(result.folds);
  return Object.freeze(result);
}

