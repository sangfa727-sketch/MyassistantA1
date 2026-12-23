import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const abs = value => value.compare("0") < 0 ? new Decimal(-value.coefficient, value.scale) : value;
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_ADX_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_ADX_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const precisionCheck = precision => {
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_PRECISION", "precision must be an integer from 0 to 26.");
};
const positiveInteger = (value, field, max) => {
  if (!Number.isInteger(value) || value < 1 || value > max) fail("INVALID_ADX_PERIOD", field + " must be an integer from 1 to " + max + ".");
};

/**
 * Calculate Wilder's Directional Movement Index and ADX from ordered OHLC candles.
 * ADX measures trend strength; +DI/-DI provide directional context but are not
 * entry signals. The first ADX value requires 2 * period candles.
 */
export function calculateADX(input = {}) {
  fields(input, ["candles", "period", "precision", "weakTrendThreshold", "strongTrendThreshold"], "input");
  const {
    candles, period = 14, precision = 8,
    weakTrendThreshold = "20", strongTrendThreshold = "25"
  } = input;
  positiveInteger(period, "period", 500);
  if (period < 2) fail("INVALID_ADX_PERIOD", "period must be an integer from 2 to 500.");
  precisionCheck(precision);
  const weakThreshold = Decimal.from(weakTrendThreshold);
  const strongThreshold = Decimal.from(strongTrendThreshold);
  if (weakThreshold.compare("0") <= 0 || strongThreshold.compare(weakThreshold) <= 0 || strongThreshold.compare("100") > 0) {
    fail("INVALID_ADX_THRESHOLD", "Thresholds must satisfy 0 < weakTrendThreshold < strongTrendThreshold <= 100.");
  }
  if (!Array.isArray(candles) || candles.length < period * 2 || candles.length > 5000) {
    fail("INVALID_ADX_CANDLES", "Provide at least 2 * period and at most 5000 OHLC candles.");
  }
  for (let i = 0; i < candles.length; i += 1) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_ADX_CANDLES", "Candle series cannot be sparse.");
    fields(candles[i], ["high", "low", "close", "timestamp"], "candle");
  }

  const normalized = candles.map((candle, index) => {
    const high = Decimal.from(candle.high);
    const low = Decimal.from(candle.low);
    const close = Decimal.from(candle.close);
    if (low.compare(high) > 0 || close.compare(low) < 0 || close.compare(high) > 0) {
      fail("INVALID_ADX_OHLC", "Candle " + index + " must satisfy low <= close <= high.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_ADX_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { high, low, close, timestamp: candle.timestamp ?? null };
  });

  const trueRanges = [Decimal.from("0")];
  const positiveMoves = [Decimal.from("0")];
  const negativeMoves = [Decimal.from("0")];
  for (let i = 1; i < normalized.length; i += 1) {
    const current = normalized[i];
    const previous = normalized[i - 1];
    const upMove = current.high.subtract(previous.high);
    const downMove = previous.low.subtract(current.low);
    const plusDM = upMove.compare(downMove) > 0 && upMove.compare("0") > 0 ? upMove : Decimal.from("0");
    const minusDM = downMove.compare(upMove) > 0 && downMove.compare("0") > 0 ? downMove : Decimal.from("0");
    const intrabar = current.high.subtract(current.low);
    const highGap = abs(current.high.subtract(previous.close));
    const lowGap = abs(current.low.subtract(previous.close));
    trueRanges.push([intrabar, highGap, lowGap].reduce((largest, value) => value.compare(largest) > 0 ? value : largest));
    positiveMoves.push(plusDM);
    negativeMoves.push(minusDM);
  }

  let smoothedTR = trueRanges.slice(1, period + 1).reduce((sum, value) => sum.add(value), Decimal.from("0"));
  let smoothedPlus = positiveMoves.slice(1, period + 1).reduce((sum, value) => sum.add(value), Decimal.from("0"));
  let smoothedMinus = negativeMoves.slice(1, period + 1).reduce((sum, value) => sum.add(value), Decimal.from("0"));
  const dxValues = [];
  const directionalRows = [];
  const calculateDirectional = index => {
    const plusDI = smoothedTR.compare("0") === 0 ? Decimal.from("0") : smoothedPlus.multiply("100").divide(smoothedTR, precision + 4).value;
    const minusDI = smoothedTR.compare("0") === 0 ? Decimal.from("0") : smoothedMinus.multiply("100").divide(smoothedTR, precision + 4).value;
    const total = plusDI.add(minusDI);
    const dx = total.compare("0") === 0 ? Decimal.from("0") : abs(plusDI.subtract(minusDI)).multiply("100").divide(total, precision + 4).value;
    dxValues.push(dx);
    const direction = smoothedPlus.compare(smoothedMinus) > 0 ? "bullish" :
      smoothedPlus.compare(smoothedMinus) < 0 ? "bearish" : "neutral";
    directionalRows.push({ index, timestamp: normalized[index].timestamp, plusDI, minusDI, dx, direction });
  };

  calculateDirectional(period);
  for (let i = period + 1; i < normalized.length; i += 1) {
    smoothedTR = smoothedTR.subtract(smoothedTR.divide(String(period), precision + 4).value).add(trueRanges[i]);
    smoothedPlus = smoothedPlus.subtract(smoothedPlus.divide(String(period), precision + 4).value).add(positiveMoves[i]);
    smoothedMinus = smoothedMinus.subtract(smoothedMinus.divide(String(period), precision + 4).value).add(negativeMoves[i]);
    calculateDirectional(i);
  }

  let adx = dxValues.slice(0, period).reduce((sum, value) => sum.add(value), Decimal.from("0")).divide(String(period), precision + 4).value;
  const rows = [];
  for (let i = period - 1; i < directionalRows.length; i += 1) {
    if (i > period - 1) adx = adx.multiply(String(period - 1)).add(dxValues[i]).divide(String(period), precision + 4).value;
    const directional = directionalRows[i];
    if (i < period - 1) continue;
    const direction = directional.direction;
    const strength = adx.compare(strongThreshold) >= 0 ? "strong-trend" :
      adx.compare(weakThreshold) >= 0 ? "developing-trend" : "weak-trend";
    rows.push(Object.freeze({
      index: directional.index,
      timestamp: directional.timestamp,
      plusDI: directional.plusDI.divide("1", precision).value.toString(),
      minusDI: directional.minusDI.divide("1", precision).value.toString(),
      dx: directional.dx.divide("1", precision).value.toString(),
      adx: adx.divide("1", precision).value.toString(),
      direction,
      trendStrength: strength
    }));
  }

  const latest = rows[rows.length - 1];
  return Object.freeze({
    ok: true,
    indicator: "ADX",
    method: "Wilder DMI and ADX smoothing",
    period,
    observations: candles.length,
    value: latest.adx,
    plusDI: latest.plusDI,
    minusDI: latest.minusDI,
    direction: latest.direction,
    trendStrength: latest.trendStrength,
    weakTrendThreshold: weakThreshold.toString(),
    strongTrendThreshold: strongThreshold.toString(),
    series: Object.freeze(rows),
    interpretation: "ADX measures trend strength, not direction. +DI/-DI indicate relative directional movement; these values are historical indicator readings, not forecasts or standalone trade signals.",
    trace: Object.freeze(["validate-period-thresholds-and-candles", "calculate-true-range-and-directional-movement", "apply-wilder-smoothing-to-tr-and-dm", "calculate-plus-minus-di-and-dx", "seed-and-smooth-adx", "classify-direction-and-trend-strength"])
  });
}
