import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const allowed = (value, fields, label) => {
  if (!plain(value)) fail("INVALID_MARKET_DATA", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!fields.includes(key)) fail("UNEXPECTED_MARKET_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const decimalValue = (value, field) => Decimal.from(value);
const nonNegative = (value, field) => {
  const result = Decimal.from(value);
  if (result.compare("0") < 0) fail("INVALID_MARKET_VALUE", field + " cannot be negative.");
  return result;
};
const positiveInteger = (value, field, max) => {
  if (!Number.isInteger(value) || value < 1 || value > max) fail("INVALID_MARKET_PERIOD", field + " must be an integer from 1 to " + max + ".");
};

function normalizeCandle(input, index) {
  allowed(input, ["open", "high", "low", "close", "volume", "timestamp"], "candle");
  const open = decimalValue(input.open, "open");
  const high = decimalValue(input.high, "high");
  const low = decimalValue(input.low, "low");
  const close = decimalValue(input.close, "close");
  const volume = input.volume === undefined ? null : nonNegative(input.volume, "volume");
  if (low.compare(high) > 0 || low.compare(open) > 0 || low.compare(close) > 0 || high.compare(open) < 0 || high.compare(close) < 0) {
    fail("INVALID_OHLC_ORDER", "Candle " + index + " must satisfy low <= open/close <= high.");
  }
  if (input.timestamp !== undefined && !(typeof input.timestamp === "string" && input.timestamp.length > 0 && input.timestamp.length <= 64 || Number.isSafeInteger(input.timestamp) && input.timestamp >= 0)) {
    fail("INVALID_CANDLE_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
  }
  return { open, high, low, close, volume, timestamp: input.timestamp ?? null };
}

/** Validate OHLCV candles and derive reproducible candle geometry and direction metrics. */
export function analyzeCandles({ candles } = {}) {
  if (!Array.isArray(candles) || candles.length < 1 || candles.length > 5000) fail("INVALID_CANDLE_SERIES", "Provide 1 to 5000 candles.");
  for (let i = 0; i < candles.length; i += 1) if (!Object.hasOwn(candles, i)) fail("INVALID_CANDLE_SERIES", "Candle series cannot be sparse.");
  const rows = candles.map((input, index) => {
    const c = normalizeCandle(input, index);
    const range = c.high.subtract(c.low);
    const body = c.close.subtract(c.open);
    const absBody = body.compare("0") < 0 ? new Decimal(-body.coefficient, body.scale) : body;
    const upperWick = c.high.subtract(c.open.compare(c.close) > 0 ? c.open : c.close);
    const lowerWick = (c.open.compare(c.close) < 0 ? c.open : c.close).subtract(c.low);
    const pct = value => range.compare("0") === 0 ? null : value.divide(range, 8).value.multiply("100").toString();
    const closeLocation = range.compare("0") === 0 ? null : c.close.subtract(c.low).divide(range, 8).value.toString();
    const direction = body.compare("0") > 0 ? "bullish" : body.compare("0") < 0 ? "bearish" : "neutral";
    return Object.freeze({
      index, timestamp: c.timestamp, open: c.open.toString(), high: c.high.toString(), low: c.low.toString(), close: c.close.toString(),
      volume: c.volume?.toString() ?? null, range: range.toString(), body: body.toString(), bodyPercentOfRange: pct(absBody),
      upperWick: upperWick.toString(), upperWickPercentOfRange: pct(upperWick), lowerWick: lowerWick.toString(),
      lowerWickPercentOfRange: pct(lowerWick), closeLocationWithinRange: closeLocation, direction,
      isDoji: range.compare("0") === 0 || absBody.divide(range, 8).value.compare("0.1") <= 0
    });
  });
  const bullish = rows.filter(row => row.direction === "bullish").length;
  const bearish = rows.filter(row => row.direction === "bearish").length;
  const neutral = rows.length - bullish - bearish;
  return Object.freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.7.0", count: rows.length,
    candles: Object.freeze(rows),
    summary: Object.freeze({ bullish, bearish, neutral, averageRange: rows.reduce((sum, row) => sum.add(row.range), Decimal.from("0")).divide(String(rows.length), 8).value.toString(), volumeAvailable: rows.every(row => row.volume !== null) }),
    trace: Object.freeze(["validate-candle-series", "validate-ohlc-order-and-values", "derive-candle-geometry", "aggregate-direction-and-range"])
  });
}

/** Calculate a simple moving average over the latest complete period. */
export function calculateSMA({ values, period, precision = 8 } = {}) {
  positiveInteger(period, "period", 5000);
  if (!Array.isArray(values) || values.length < period || values.length > 5000) fail("INVALID_INDICATOR_SERIES", "Provide at least period and at most 5000 values.");
  for (let i = values.length - period; i < values.length; i += 1) if (!Object.hasOwn(values, i)) fail("INVALID_INDICATOR_SERIES", "Selected SMA values cannot be sparse.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 30) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 30.");
  const selected = values.slice(-period).map((value, index) => decimalValue(value, "values[" + index + "]"));
  const total = selected.reduce((sum, value) => sum.add(value), Decimal.from("0"));
  return Object.freeze({ ok: true, indicator: "SMA", period, value: total.divide(String(period), precision).value.toString(), observations: period, trace: Object.freeze(["validate-series-and-period", "sum-latest-observations", "divide-by-period"]) });
}

/** Calculate Wilder RSI from closing prices; returns null until enough observations exist. */
export function calculateRSI({ closes, period = 14, precision = 8 } = {}) {
  positiveInteger(period, "period", 500);
  if (!Array.isArray(closes) || closes.length > 5001) fail("INVALID_INDICATOR_SERIES", "closes must be a dense array of at most 5001 values.");
  for (let i = 0; i < closes.length; i += 1) if (!Object.hasOwn(closes, i)) fail("INVALID_INDICATOR_SERIES", "closes cannot be sparse.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 26 for guarded intermediate calculations.");
  const prices = closes.map((value, index) => decimalValue(value, "closes[" + index + "]"));
  if (prices.length <= period) return Object.freeze({ ok: true, indicator: "RSI", period, value: null, status: "insufficient-data", observations: prices.length });
  let gains = Decimal.from("0"), losses = Decimal.from("0");
  for (let i = 1; i <= period; i += 1) {
    const change = prices[i].subtract(prices[i - 1]);
    if (change.compare("0") > 0) gains = gains.add(change);
    else if (change.compare("0") < 0) losses = losses.add(new Decimal(-change.coefficient, change.scale));
  }
  let avgGain = gains.divide(String(period), precision + 4).value;
  let avgLoss = losses.divide(String(period), precision + 4).value;
  for (let i = period + 1; i < prices.length; i += 1) {
    const change = prices[i].subtract(prices[i - 1]);
    const gain = change.compare("0") > 0 ? change : Decimal.from("0");
    const loss = change.compare("0") < 0 ? new Decimal(-change.coefficient, change.scale) : Decimal.from("0");
    avgGain = avgGain.multiply(String(period - 1)).add(gain).divide(String(period), precision + 4).value;
    avgLoss = avgLoss.multiply(String(period - 1)).add(loss).divide(String(period), precision + 4).value;
  }
  let value;
  if (avgLoss.compare("0") === 0) value = avgGain.compare("0") === 0 ? "50" : "100";
  else if (avgGain.compare("0") === 0) value = "0";
  else {
    const rs = avgGain.divide(avgLoss, precision + 4).value;
    value = Decimal.from("100").subtract(Decimal.from("100").divide(Decimal.from("1").add(rs), precision + 4).value).toString();
  }
  return Object.freeze({ ok: true, indicator: "RSI", period, value: Decimal.from(value).divide("1", precision).value.toString(), status: "calculated", observations: closes.length, method: "Wilder smoothing" });
}
