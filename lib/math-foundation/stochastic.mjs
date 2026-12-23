import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_STOCHASTIC_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_STOCHASTIC_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const positiveInteger = (value, field, max) => {
  if (!Number.isInteger(value) || value < 1 || value > max) fail("INVALID_STOCHASTIC_PERIOD", field + " must be an integer from 1 to " + max + ".");
};
const display = (value, precision) => value.divide("1", precision).value.toString();
const average = values => values.reduce((sum, value) => sum.add(value), Decimal.from("0")).divide(String(values.length), 12).value;

/** Calculate the Slow Stochastic Oscillator from ordered high/low/close candles. */
export function calculateStochastic(input = {}) {
  fields(input, ["candles", "kPeriod", "smoothKPeriod", "dPeriod", "precision"], "input");
  const { candles, kPeriod = 14, smoothKPeriod = 3, dPeriod = 3, precision = 8 } = input;
  positiveInteger(kPeriod, "kPeriod", 500);
  positiveInteger(smoothKPeriod, "smoothKPeriod", 500);
  positiveInteger(dPeriod, "dPeriod", 500);
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  const minimum = kPeriod + smoothKPeriod + dPeriod - 2;
  if (!Array.isArray(candles) || candles.length < minimum || candles.length > 5000) {
    fail("INVALID_STOCHASTIC_SERIES", "Provide at least kPeriod + smoothKPeriod + dPeriod - 2 and at most 5000 candles.");
  }
  for (let i = 0; i < candles.length; i += 1) if (!Object.hasOwn(candles, i)) fail("INVALID_STOCHASTIC_SERIES", "Candle series cannot be sparse.");

  const normalized = candles.map((candle, index) => {
    fields(candle, ["open", "high", "low", "close", "timestamp"], "candle[" + index + "]");
    const high = Decimal.from(candle.high);
    const low = Decimal.from(candle.low);
    const close = Decimal.from(candle.close);
    if (high.compare("0") <= 0 || low.compare("0") <= 0 || close.compare("0") <= 0) fail("INVALID_STOCHASTIC_PRICE", "Candle prices must be greater than zero.");
    if (high.scale > 6 || low.scale > 6 || close.scale > 6) fail("INVALID_STOCHASTIC_PRICE_SCALE", "Candle prices may contain at most 6 decimal places.");
    if (low.compare(high) > 0 || close.compare(low) < 0 || close.compare(high) > 0) fail("INVALID_STOCHASTIC_OHLC", "Each candle must satisfy low <= close <= high.");
    if (candle.open !== undefined) {
      const open = Decimal.from(candle.open);
      if (open.compare(low) < 0 || open.compare(high) > 0) fail("INVALID_STOCHASTIC_OHLC", "An optional open price must be within the candle low/high range.");
      if (open.scale > 6) fail("INVALID_STOCHASTIC_PRICE_SCALE", "Candle prices may contain at most 6 decimal places.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_STOCHASTIC_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { high, low, close, timestamp: candle.timestamp ?? null };
  });

  const rawRows = [];
  for (let i = kPeriod - 1; i < normalized.length; i += 1) {
    let highest = normalized[i].high;
    let lowest = normalized[i].low;
    for (let j = i - kPeriod + 1; j <= i; j += 1) {
      if (normalized[j].high.compare(highest) > 0) highest = normalized[j].high;
      if (normalized[j].low.compare(lowest) < 0) lowest = normalized[j].low;
    }
    const range = highest.subtract(lowest);
    const rawK = range.compare("0") === 0
      ? Decimal.from("50")
      : normalized[i].close.subtract(lowest).divide(range, 12).value.multiply("100");
    rawRows.push({ index: i, rawK });
  }

  const slowRows = [];
  for (let i = smoothKPeriod - 1; i < rawRows.length; i += 1) {
    slowRows.push({ index: rawRows[i].index, rawK: rawRows[i].rawK, percentK: average(rawRows.slice(i - smoothKPeriod + 1, i + 1).map(row => row.rawK)) });
  }
  const rows = [];
  for (let i = dPeriod - 1; i < slowRows.length; i += 1) {
    const source = slowRows[i];
    const percentD = average(slowRows.slice(i - dPeriod + 1, i + 1).map(row => row.percentK));
    const zone = source.percentK.compare("80") >= 0 ? "overbought" : source.percentK.compare("20") <= 0 ? "oversold" : "neutral";
    rows.push({ index: source.index, rawK: source.rawK, percentK: source.percentK, percentD, zone });
  }
  const latest = rows[rows.length - 1];
  const previous = rows.length > 1 ? rows[rows.length - 2] : null;
  const crossover = !previous ? "insufficient-history" :
    latest.percentK.compare(latest.percentD) > 0 && previous.percentK.compare(previous.percentD) <= 0 ? "bullish-crossover" :
    latest.percentK.compare(latest.percentD) < 0 && previous.percentK.compare(previous.percentD) >= 0 ? "bearish-crossover" : "no-crossover";
  const series = rows.map(row => Object.freeze({
    index: row.index,
    timestamp: normalized[row.index].timestamp,
    rawK: display(row.rawK, precision),
    percentK: display(row.percentK, precision),
    percentD: display(row.percentD, precision),
    zone: row.zone
  }));
  return Object.freeze({
    ok: true,
    indicator: "Stochastic Oscillator",
    method: "Rolling high/low range; raw %K smoothed by SMA; %D is SMA of smoothed %K",
    kPeriod,
    smoothKPeriod,
    dPeriod,
    observations: candles.length,
    rawK: display(latest.rawK, precision),
    percentK: display(latest.percentK, precision),
    percentD: display(latest.percentD, precision),
    zone: latest.zone,
    crossover,
    series: Object.freeze(series),
    interpretation: "The Stochastic Oscillator measures the close's position within its recent high-low range. Overbought/oversold readings can persist in strong trends; crossovers and zones are contextual diagnostics, not forecasts or standalone trade signals.",
    trace: Object.freeze(["validate-periods-and-ohlc-series", "calculate-rolling-high-low-range", "derive-raw-percent-k", "smooth-percent-k", "calculate-percent-d-and-classify-zone-crossover"])
  });
}
