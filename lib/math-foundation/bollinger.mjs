import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_BOLLINGER_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_BOLLINGER_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const precisionCheck = precision => {
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
};
const positiveInteger = (value, field, max) => {
  if (!Number.isInteger(value) || value < 2 || value > max) fail("INVALID_BOLLINGER_PERIOD", field + " must be an integer from 2 to " + max + ".");
};
function sqrtDecimal(value, precision) {
  if (value.compare("0") < 0) fail("INVALID_BOLLINGER_VARIANCE", "Variance cannot be negative.");
  if (value.compare("0") === 0) return Decimal.from("0");
  const work = precision + 6;
  let estimate = value.compare("1") >= 0 ? value : Decimal.from("1");
  for (let i = 0; i < 160; i += 1) {
    const next = estimate.add(value.divide(estimate, work).value).divide("2", work).value;
    if (next.compare(estimate) === 0) break;
    estimate = next;
  }
  return estimate.divide("1", precision).value;
}

/** Calculate population-standard-deviation Bollinger Bands from ordered closing prices. */
export function calculateBollingerBands(input = {}) {
  fields(input, ["closes", "period", "multiplier", "precision", "squeezeLookback", "squeezeThreshold"], "input");
  const { closes, period = 20, multiplier = "2", precision = 8, squeezeLookback = 20, squeezeThreshold = "0.8" } = input;
  positiveInteger(period, "period", 500);
  positiveInteger(squeezeLookback, "squeezeLookback", 500);
  precisionCheck(precision);
  const k = Decimal.from(multiplier);
  const squeeze = Decimal.from(squeezeThreshold);
  if (k.scale > 16 || squeeze.scale > 14) fail("INVALID_BOLLINGER_OPTION_SCALE", "multiplier and squeezeThreshold exceed the supported decimal scale.");
  if (k.compare("0") <= 0 || k.compare("10") > 0) fail("INVALID_BOLLINGER_MULTIPLIER", "multiplier must be greater than 0 and at most 10.");
  if (squeeze.compare("0") <= 0 || squeeze.compare("1") >= 0) fail("INVALID_BOLLINGER_SQUEEZE_THRESHOLD", "squeezeThreshold must be between 0 and 1.");
  if (!Array.isArray(closes) || closes.length < period || closes.length > 5000) fail("INVALID_BOLLINGER_SERIES", "Provide period to 5000 closing prices.");
  for (let i = 0; i < closes.length; i += 1) if (!Object.hasOwn(closes, i)) fail("INVALID_BOLLINGER_SERIES", "Closing-price series cannot be sparse.");
  const prices = closes.map(value => {
    const price = Decimal.from(value);
    if (price.scale > 12) fail("INVALID_BOLLINGER_PRICE_SCALE", "Closing prices may contain at most 12 decimal places for guarded variance calculations.");
    return price;
  });
  const calculationPrecision = 24;\n  const rows = [];
  for (let end = period; end <= prices.length; end += 1) {
    const window = prices.slice(end - period, end);
    const mean = window.reduce((sum, value) => sum.add(value), Decimal.from("0")).divide(String(period), calculationPrecision).value;
    const variance = window.reduce((sum, value) => {
      const delta = value.subtract(mean);
      return sum.add(delta.multiply(delta));
    }, Decimal.from("0")).divide(String(period), calculationPrecision).value;
    const deviation = sqrtDecimal(variance, calculationPrecision);
    const upper = mean.add(deviation.multiply(k));
    const lower = mean.subtract(deviation.multiply(k));
    const widthBase = mean.compare("0") < 0 ? new Decimal(-mean.coefficient, mean.scale) : mean;
    const width = widthBase.compare("0") === 0 ? null : upper.subtract(lower).divide(widthBase, calculationPrecision).value.multiply("100");
    const close = prices[end - 1];
    const percentB = upper.compare(lower) === 0 ? null : close.subtract(lower).divide(upper.subtract(lower), calculationPrecision).value;
    rows.push({ index: end - 1, middle: mean, upper, lower, standardDeviation: deviation, bandwidthPercent: width, percentB });
  }
  const latest = rows[rows.length - 1];
  const prior = rows.slice(Math.max(0, rows.length - squeezeLookback - 1), -1).filter(row => row.bandwidthPercent !== null);
  const baseline = prior.length ? prior.reduce((sum, row) => sum.add(row.bandwidthPercent), Decimal.from("0")).divide(String(prior.length), calculationPrecision).value : null;
  const squeezeRatio = baseline === null || baseline.compare("0") === 0 || latest.bandwidthPercent === null ? null : latest.bandwidthPercent.divide(baseline, calculationPrecision).value;
  const volatilityState = squeezeRatio === null ? "insufficient-baseline" : latest.bandwidthPercent.compare(baseline.multiply(squeeze)) <= 0 ? "squeeze" : "normal";
  const display = value => value?.divide("1", precision).value.toString() ?? null;
  const series = rows.map(row => Object.freeze({
    index: row.index, middle: display(row.middle), upper: display(row.upper), lower: display(row.lower),
    standardDeviation: display(row.standardDeviation), bandwidthPercent: display(row.bandwidthPercent),
    percentB: display(row.percentB)
  }));
  return Object.freeze({
    ok: true, indicator: "Bollinger Bands", method: "SMA with population standard deviation",
    period, multiplier: k.toString(), observations: closes.length,
    middle: display(latest.middle), upper: display(latest.upper), lower: display(latest.lower),
    standardDeviation: display(latest.standardDeviation), bandwidthPercent: display(latest.bandwidthPercent),
    percentB: display(latest.percentB), volatilityState,
    squeezeRatio: display(squeezeRatio), baselineBandwidthPercent: display(baseline),
    series: Object.freeze(series), trace: Object.freeze(["validate-close-series-and-options", "calculate-rolling-sma", "calculate-population-standard-deviation", "derive-bands-and-bandwidth", "classify-relative-volatility"])
  });
}
