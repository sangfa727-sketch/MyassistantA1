import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_ATR_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_ATR_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const abs = value => value.compare("0") < 0 ? new Decimal(-value.coefficient, value.scale) : value;
const precisionCheck = precision => {
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 26.");
};
const positiveInteger = (value, field, max) => {
  if (!Number.isInteger(value) || value < 1 || value > max) fail("INVALID_ATR_PERIOD", field + " must be an integer from 1 to " + max + ".");
};

/**
 * Calculate Wilder ATR from ordered OHLC candles. ATR is a volatility measure,
 * not a directional signal or a guaranteed stop-distance estimate.
 */
export function calculateATR(input = {}) {
  fields(input, ["candles", "period", "precision", "expansionThreshold", "contractionThreshold"], "input");
  const { candles, period = 14, precision = 8, expansionThreshold = "1.25", contractionThreshold = "0.8" } = input;
  positiveInteger(period, "period", 500);
  precisionCheck(precision);
  const expansion = Decimal.from(expansionThreshold);
  const contraction = Decimal.from(contractionThreshold);
  if (expansion.compare("1") <= 0 || contraction.compare("0") <= 0 || contraction.compare("1") >= 0) {
    fail("INVALID_ATR_REGIME_THRESHOLD", "expansionThreshold must be above 1 and contractionThreshold must be between 0 and 1.");
  }
  if (!Array.isArray(candles) || candles.length < period || candles.length > 5000) {
    fail("INVALID_ATR_CANDLE_SERIES", "Provide period to 5000 OHLC candles.");
  }
  for (let i = 0; i < candles.length; i += 1) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_ATR_CANDLE_SERIES", "Candle series cannot be sparse.");
    fields(candles[i], ["high", "low", "close", "timestamp"], "candle");
  }

  const normalized = candles.map((candle, index) => {
    const high = Decimal.from(candle.high);
    const low = Decimal.from(candle.low);
    const close = Decimal.from(candle.close);
    if (low.compare(high) > 0 || close.compare(low) < 0 || close.compare(high) > 0) {
      fail("INVALID_ATR_OHLC", "Candle " + index + " must satisfy low <= close <= high.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_ATR_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { high, low, close, timestamp: candle.timestamp ?? null };
  });

  const trueRanges = normalized.map((candle, index) => {
    const range = candle.high.subtract(candle.low);
    if (index === 0) return range;
    const previousClose = normalized[index - 1].close;
    const highGap = abs(candle.high.subtract(previousClose));
    const lowGap = abs(candle.low.subtract(previousClose));
    return [range, highGap, lowGap].reduce((largest, value) => value.compare(largest) > 0 ? value : largest);
  });

  const initialTotal = trueRanges.slice(0, period).reduce((sum, value) => sum.add(value), Decimal.from("0"));
  let atr = initialTotal.divide(String(period), precision + 4).value;
  const rows = [];
  const exactAtrValues = [];
  for (let index = period - 1; index < normalized.length; index += 1) {
    if (index > period - 1) {
      atr = atr.multiply(String(period - 1)).add(trueRanges[index]).divide(String(period), precision + 4).value;
    }
    exactAtrValues.push(atr);
    const close = normalized[index].close;
    const atrPercent = close.compare("0") === 0 ? null : atr.multiply("100").divide(close, precision).value.toString();
    rows.push(Object.freeze({
      index,
      timestamp: normalized[index].timestamp,
      trueRange: trueRanges[index].toString(),
      atr: atr.divide("1", precision).value.toString(),
      atrPercent
    }));
  }

  const latest = exactAtrValues[exactAtrValues.length - 1];
  const baselineValues = exactAtrValues.slice(0, -1);
  const baseline = baselineValues.length === 0 ? null :
    baselineValues.reduce((sum, value) => sum.add(value), Decimal.from("0")).divide(String(baselineValues.length), precision + 4).value;
  const expansionRatio = baseline === null || baseline.compare("0") === 0 ? null : latest.divide(baseline, precision).value;
  const regime = expansionRatio === null ? "insufficient-baseline" :
    latest.compare(baseline.multiply(expansion)) >= 0 ? "expanding" :
    latest.compare(baseline.multiply(contraction)) <= 0 ? "contracting" : "stable";

  return Object.freeze({
    ok: true,
    indicator: "ATR",
    method: "Wilder smoothing",
    period,
    observations: candles.length,
    value: latest.divide("1", precision).value.toString(),
    atrPercent: rows[rows.length - 1].atrPercent,
    baselineAtr: baseline?.divide("1", precision).value.toString() ?? null,
    expansionRatio: expansionRatio?.toString() ?? null,
    volatilityRegime: regime,
    expansionThreshold: expansion.toString(),
    contractionThreshold: contraction.toString(),
    series: Object.freeze(rows),
    trace: Object.freeze(["validate-period-and-candles", "validate-ohlc-and-timestamps", "calculate-true-range-including-gaps", "seed-atr-with-simple-average", "apply-wilder-smoothing", "compare-latest-atr-with-prior-baseline"])
  });
}
