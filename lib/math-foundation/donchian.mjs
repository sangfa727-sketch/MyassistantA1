import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_DONCHIAN_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_DONCHIAN_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const positiveInteger = (value, field, max) => {
  if (!Number.isInteger(value) || value < 1 || value > max) fail("INVALID_DONCHIAN_PERIOD", field + " must be an integer from 1 to " + max + ".");
};
const display = (value, precision) => value === null ? null : value.divide("1", precision).value.toString();

/**
 * Calculate a Donchian Channel from ordered OHLC candles.
 * Breakout checks compare the current close with the prior completed channel,
 * excluding the current candle to avoid self-inclusion and look-ahead bias.
 */
export function calculateDonchianChannel(input = {}) {
  fields(input, ["candles", "period", "precision"], "input");
  const { candles, period = 20, precision = 8 } = input;
  positiveInteger(period, "period", 500);
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) {
    fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  }
  if (!Array.isArray(candles) || candles.length < period || candles.length > 5000) {
    fail("INVALID_DONCHIAN_SERIES", "Provide period to 5000 OHLC candles.");
  }
  for (let i = 0; i < candles.length; i += 1) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_DONCHIAN_SERIES", "Candle series cannot be sparse.");
    fields(candles[i], ["high", "low", "close", "timestamp"], "candle");
  }

  const normalized = candles.map((candle, index) => {
    const high = Decimal.from(candle.high);
    const low = Decimal.from(candle.low);
    const close = Decimal.from(candle.close);
    if (high.scale > 12 || low.scale > 12 || close.scale > 12) {
      fail("INVALID_DONCHIAN_PRICE_SCALE", "OHLC prices may contain at most 12 decimal places.");
    }
    if (low.compare("0") <= 0 || close.compare("0") <= 0 || high.compare("0") <= 0) {
      fail("INVALID_DONCHIAN_PRICE", "OHLC prices must be positive.");
    }
    if (low.compare(high) > 0 || close.compare(low) < 0 || close.compare(high) > 0) {
      fail("INVALID_DONCHIAN_OHLC", "Candle " + index + " must satisfy low <= close <= high.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_DONCHIAN_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { high, low, close, timestamp: candle.timestamp ?? null };
  });

  const rows = [];
  for (let index = period - 1; index < normalized.length; index += 1) {
    const window = normalized.slice(index - period + 1, index + 1);
    const upper = window.reduce((best, candle) => candle.high.compare(best) > 0 ? candle.high : best, window[0].high);
    const lower = window.reduce((best, candle) => candle.low.compare(best) < 0 ? candle.low : best, window[0].low);
    const middle = upper.add(lower).divide("2", 12).value;
    const width = upper.subtract(lower);
    const widthPercent = middle.compare("0") === 0 ? null : width.multiply("100").divide(middle, 12).value;

    let priorUpper = null;
    let priorLower = null;
    let breakout = "insufficient-history";
    if (index >= period) {
      const priorWindow = normalized.slice(index - period, index);
      priorUpper = priorWindow.reduce((best, candle) => candle.high.compare(best) > 0 ? candle.high : best, priorWindow[0].high);
      priorLower = priorWindow.reduce((best, candle) => candle.low.compare(best) < 0 ? candle.low : best, priorWindow[0].low);
      breakout = normalized[index].close.compare(priorUpper) > 0 ? "bullish-breakout" :
        normalized[index].close.compare(priorLower) < 0 ? "bearish-breakout" : "no-breakout";
    }
    const closeLocation = width.compare("0") === 0 ? null :
      normalized[index].close.subtract(lower).divide(width, 12).value;
    rows.push(Object.freeze({
      index,
      timestamp: normalized[index].timestamp,
      upper: display(upper, precision),
      middle: display(middle, precision),
      lower: display(lower, precision),
      width: display(width, precision),
      widthPercent: display(widthPercent, precision),
      closeLocation: display(closeLocation, precision),
      priorUpper: display(priorUpper, precision),
      priorLower: display(priorLower, precision),
      breakout
    }));
  }

  const latest = rows[rows.length - 1];
  return Object.freeze({
    ok: true,
    indicator: "Donchian Channel",
    method: "Rolling highest high and lowest low; breakout compared with prior completed channel",
    period,
    precision,
    observations: candles.length,
    upper: latest.upper,
    middle: latest.middle,
    lower: latest.lower,
    width: latest.width,
    widthPercent: latest.widthPercent,
    closeLocation: latest.closeLocation,
    priorUpper: latest.priorUpper,
    priorLower: latest.priorLower,
    breakout: latest.breakout,
    series: Object.freeze(rows),
    interpretation: "Donchian Channels describe the recent price range. Breakouts compare the current close against the preceding period's completed high/low channel; they are context, not guaranteed continuation or standalone trade signals.",
    limitations: "Caller must provide completed OHLC candles in chronological order with consistent instrument, timeframe and session boundaries. Feed continuity, duplicate timestamps, spread, slippage and live market data are outside this calculation.",
    trace: Object.freeze(["validate-period-precision-and-candles", "validate-positive-ohlc-and-timestamps", "calculate-current-rolling-high-low-channel", "compare-close-with-prior-completed-channel", "derive-width-and-close-location"])
  });
}
