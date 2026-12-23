import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_SUPERTREND_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_SUPERTREND_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const abs = value => value.compare("0") < 0 ? new Decimal(-value.coefficient, value.scale) : value;
const precisionCheck = precision => {
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_SUPERTREND_PRECISION", "precision must be an integer from 0 to 26.");
};

/**
 * Calculate the ATR-based Supertrend indicator from chronological, completed OHLC candles.
 * Direction changes are confirmed by close crossing the prior active band.
 */
export function calculateSupertrend(input = {}) {
  fields(input, ["candles", "period", "multiplier", "precision"], "input");
  const { candles, period = 10, multiplier = "3", precision = 8 } = input;
  if (!Number.isInteger(period) || period < 1 || period > 500) fail("INVALID_SUPERTREND_PERIOD", "period must be an integer from 1 to 500.");
  precisionCheck(precision);
  const factor = Decimal.from(multiplier);
  if (factor.compare("0") <= 0 || factor.compare("100") > 0) {
    fail("INVALID_SUPERTREND_MULTIPLIER", "multiplier must be greater than 0 and no greater than 100.");
  }
  if (!Array.isArray(candles) || candles.length < period || candles.length > 5000) {
    fail("INVALID_SUPERTREND_CANDLES", "Provide period to 5000 OHLC candles.");
  }
  for (let i = 0; i < candles.length; i += 1) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_SUPERTREND_CANDLES", "Candle series cannot be sparse.");
    fields(candles[i], ["high", "low", "close", "timestamp"], "candle");
  }

  const normalized = candles.map((candle, index) => {
    const high = Decimal.from(candle.high);
    const low = Decimal.from(candle.low);
    const close = Decimal.from(candle.close);
    if (low.compare("0") <= 0 || high.compare("0") <= 0 || close.compare("0") <= 0 ||
        low.compare(high) > 0 || close.compare(low) < 0 || close.compare(high) > 0) {
      fail("INVALID_SUPERTREND_OHLC", "Candle " + index + " must contain positive prices and satisfy low <= close <= high.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_SUPERTREND_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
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

  const seed = trueRanges.slice(0, period).reduce((sum, value) => sum.add(value), Decimal.from("0"));
  let atr = seed.divide(String(period), precision + 8).value;
  let previousUpper = null;
  let previousLower = null;
  let previousDirection = null;
  let previousClose = null;
  const rows = [];

  for (let index = period - 1; index < normalized.length; index += 1) {
    if (index > period - 1) {
      atr = atr.multiply(String(period - 1)).add(trueRanges[index]).divide(String(period), precision + 8).value;
    }
    const candle = normalized[index];
    const midpoint = candle.high.add(candle.low).divide("2", precision + 8).value;
    const distance = atr.multiply(factor);
    const basicUpper = midpoint.add(distance);
    const basicLower = midpoint.subtract(distance);
    const finalUpper = previousUpper === null || basicUpper.compare(previousUpper) < 0 || previousClose.compare(previousUpper) > 0
      ? basicUpper : previousUpper;
    const finalLower = previousLower === null || basicLower.compare(previousLower) > 0 || previousClose.compare(previousLower) < 0
      ? basicLower : previousLower;

    let direction;
    if (previousDirection === null) {
      direction = candle.close.compare(midpoint) >= 0 ? "bullish" : "bearish";
    } else if (previousDirection === "bearish" && candle.close.compare(previousUpper) > 0) {
      direction = "bullish";
    } else if (previousDirection === "bullish" && candle.close.compare(previousLower) < 0) {
      direction = "bearish";
    } else {
      direction = previousDirection;
    }

    const flipped = previousDirection !== null && direction !== previousDirection;
    const line = direction === "bullish" ? finalLower : finalUpper;
    rows.push(Object.freeze({
      index,
      timestamp: candle.timestamp,
      atr: atr.divide("1", precision).value.toString(),
      basicUpperBand: basicUpper.divide("1", precision).value.toString(),
      basicLowerBand: basicLower.divide("1", precision).value.toString(),
      upperBand: finalUpper.divide("1", precision).value.toString(),
      lowerBand: finalLower.divide("1", precision).value.toString(),
      supertrend: line.divide("1", precision).value.toString(),
      direction,
      flip: flipped ? (direction === "bullish" ? "bullish-flip" : "bearish-flip") : "no-flip"
    }));

    previousUpper = finalUpper;
    previousLower = finalLower;
    previousDirection = direction;
    previousClose = candle.close;
  }

  const latest = rows[rows.length - 1];
  return Object.freeze({
    ok: true,
    indicator: "Supertrend",
    method: "Wilder ATR with recursive final bands",
    period,
    multiplier: factor.toString(),
    precision,
    observations: candles.length,
    direction: latest.direction,
    value: latest.supertrend,
    upperBand: latest.upperBand,
    lowerBand: latest.lowerBand,
    atr: latest.atr,
    flip: latest.flip,
    distanceFromClose: normalized[normalized.length - 1].close.subtract(Decimal.from(latest.supertrend)).divide("1", precision).value.toString(),
    series: Object.freeze(rows),
    trace: Object.freeze(["validate-period-multiplier-and-candles", "validate-positive-ohLC-and-timestamps", "calculate-true-range-including-gaps", "seed-atr-with-simple-average", "apply-wilder-atr-smoothing", "calculate-basic-bands", "apply-recursive-final-band-rules", "confirm-direction-flips-on-close-crossing-prior-band"])
  });
}
