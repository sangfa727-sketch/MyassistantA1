import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_ICHIMOKU_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_ICHIMOKU_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const period = (value, name) => {
  if (!Number.isInteger(value) || value < 1 || value > 500) fail("INVALID_ICHIMOKU_PERIOD", name + " must be an integer from 1 to 500.");
};
const midpoint = (candles, end, length) => {
  if (end + 1 < length) return null;
  let highest = candles[end].high;
  let lowest = candles[end].low;
  for (let i = end - length + 1; i <= end; i += 1) {
    if (candles[i].high.compare(highest) > 0) highest = candles[i].high;
    if (candles[i].low.compare(lowest) < 0) lowest = candles[i].low;
  }
  return highest.add(lowest).divide("2", 12).value;
};
const display = (value, precision) => value === null ? null : value.divide("1", precision).value.toString();
const classifyCloud = (a, b) => a === null || b === null ? null : a.compare(b) > 0 ? "bullish" : a.compare(b) < 0 ? "bearish" : "neutral";
const freezeLevel = (value, precision) => display(value, precision);

/**
 * Calculate Ichimoku Kinko Hyo using completed, chronologically ordered OHLC candles.
 * Leading spans are reported both at their calculation index and at their projected index;
 * historical cloud values are separately aligned to the candle they actually describe.
 */
export function calculateIchimoku(input = {}) {
  fields(input, ["candles", "conversionPeriod", "basePeriod", "spanBPeriod", "displacement", "precision"], "input");
  const {
    candles,
    conversionPeriod = 9,
    basePeriod = 26,
    spanBPeriod = 52,
    displacement = 26,
    precision = 8
  } = input;
  period(conversionPeriod, "conversionPeriod");
  period(basePeriod, "basePeriod");
  period(spanBPeriod, "spanBPeriod");
  period(displacement, "displacement");
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  const minimum = Math.max(conversionPeriod, basePeriod, spanBPeriod);
  if (!Array.isArray(candles) || candles.length < minimum || candles.length > 5000) {
    fail("INVALID_ICHIMOKU_SERIES", "Provide at least the largest Ichimoku period and at most 5000 candles.");
  }
  for (let i = 0; i < candles.length; i += 1) if (!Object.hasOwn(candles, i)) fail("INVALID_ICHIMOKU_SERIES", "Candle series cannot be sparse.");

  const normalized = candles.map((candle, index) => {
    fields(candle, ["open", "high", "low", "close", "timestamp"], "candle[" + index + "]");
    const high = Decimal.from(candle.high);
    const low = Decimal.from(candle.low);
    const close = Decimal.from(candle.close);
    if (high.compare("0") <= 0 || low.compare("0") <= 0 || close.compare("0") <= 0) fail("INVALID_ICHIMOKU_PRICE", "Candle prices must be greater than zero.");
    if (high.scale > 6 || low.scale > 6 || close.scale > 6) fail("INVALID_ICHIMOKU_PRICE_SCALE", "Candle prices may contain at most 6 decimal places.");
    if (low.compare(high) > 0 || close.compare(low) < 0 || close.compare(high) > 0) fail("INVALID_ICHIMOKU_OHLC", "Each candle must satisfy low <= close <= high.");
    if (candle.open !== undefined) {
      const open = Decimal.from(candle.open);
      if (open.compare(low) < 0 || open.compare(high) > 0) fail("INVALID_ICHIMOKU_OHLC", "An optional open price must be within the candle low/high range.");
      if (open.scale > 6) fail("INVALID_ICHIMOKU_PRICE_SCALE", "Candle prices may contain at most 6 decimal places.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_ICHIMOKU_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { high, low, close, timestamp: candle.timestamp ?? null };
  });

  const rows = normalized.map((candle, index) => {
    const tenkan = midpoint(normalized, index, conversionPeriod);
    const kijun = midpoint(normalized, index, basePeriod);
    const spanB = midpoint(normalized, index, spanBPeriod);
    const spanA = tenkan === null || kijun === null ? null : tenkan.add(kijun).divide("2", 12).value;
    const historicalIndex = index - displacement;
    const historicalA = historicalIndex >= 0 ? (() => {
      const t = midpoint(normalized, historicalIndex, conversionPeriod);
      const k = midpoint(normalized, historicalIndex, basePeriod);
      return t === null || k === null ? null : t.add(k).divide("2", 12).value;
    })() : null;
    const historicalB = historicalIndex >= 0 ? midpoint(normalized, historicalIndex, spanBPeriod) : null;
    return {
      index,
      timestamp: candle.timestamp,
      close: candle.close,
      tenkan,
      kijun,
      spanA,
      spanB,
      cloudType: classifyCloud(spanA, spanB),
      projectedIndex: index + displacement,
      historicalCloudA: historicalA,
      historicalCloudB: historicalB,
      historicalCloudType: classifyCloud(historicalA, historicalB),
      chikouSpan: candle.close,
      chikouProjectedIndex: index - displacement
    };
  });

  const latest = rows[rows.length - 1];
  const historicalTop = latest.historicalCloudA === null || latest.historicalCloudB === null ? null :
    (latest.historicalCloudA.compare(latest.historicalCloudB) >= 0 ? latest.historicalCloudA : latest.historicalCloudB);
  const historicalBottom = latest.historicalCloudA === null || latest.historicalCloudB === null ? null :
    (latest.historicalCloudA.compare(latest.historicalCloudB) <= 0 ? latest.historicalCloudA : latest.historicalCloudB);
  const pricePosition = historicalTop === null ? "insufficient-history" :
    latest.close.compare(historicalTop) > 0 ? "above-cloud" :
    latest.close.compare(historicalBottom) < 0 ? "below-cloud" : "inside-cloud";
  const trend = pricePosition === "above-cloud" ? "bullish" :
    pricePosition === "below-cloud" ? "bearish" :
    pricePosition === "inside-cloud" ? "neutral" : "insufficient-history";
  const tenkanKijun = latest.tenkan.compare(latest.kijun) > 0 ? "bullish" :
    latest.tenkan.compare(latest.kijun) < 0 ? "bearish" : "neutral";

  const series = rows.map(row => Object.freeze({
    index: row.index,
    timestamp: row.timestamp,
    close: display(row.close, precision),
    tenkanSen: display(row.tenkan, precision),
    kijunSen: display(row.kijun, precision),
    senkouSpanA: display(row.spanA, precision),
    senkouSpanB: display(row.spanB, precision),
    leadingCloud: row.cloudType,
    leadingCloudProjectedIndex: row.projectedIndex,
    historicalCloudA: display(row.historicalCloudA, precision),
    historicalCloudB: display(row.historicalCloudB, precision),
    historicalCloud: row.historicalCloudType,
    chikouSpan: display(row.chikouSpan, precision),
    chikouProjectedIndex: row.chikouProjectedIndex >= 0 ? row.chikouProjectedIndex : null
  }));

  return Object.freeze({
    ok: true,
    indicator: "Ichimoku Kinko Hyo",
    method: "Midpoint of rolling high-low range; Senkou spans projected forward; Chikou close plotted backward",
    conversionPeriod,
    basePeriod,
    spanBPeriod,
    displacement,
    observations: candles.length,
    tenkanSen: freezeLevel(latest.tenkan, precision),
    kijunSen: freezeLevel(latest.kijun, precision),
    senkouSpanA: freezeLevel(latest.spanA, precision),
    senkouSpanB: freezeLevel(latest.spanB, precision),
    leadingCloud: latest.cloudType,
    leadingCloudProjectedIndex: latest.projectedIndex,
    futureCloudTop: freezeLevel(latest.spanA === null || latest.spanB === null ? null : latest.spanA.compare(latest.spanB) >= 0 ? latest.spanA : latest.spanB, precision),
    futureCloudBottom: freezeLevel(latest.spanA === null || latest.spanB === null ? null : latest.spanA.compare(latest.spanB) <= 0 ? latest.spanA : latest.spanB, precision),
    historicalCloudA: freezeLevel(latest.historicalCloudA, precision),
    historicalCloudB: freezeLevel(latest.historicalCloudB, precision),
    historicalCloud: latest.historicalCloudType,
    currentCloudTop: freezeLevel(historicalTop, precision),
    currentCloudBottom: freezeLevel(historicalBottom, precision),
    pricePosition,
    trend,
    tenkanKijun,
    chikouSpan: freezeLevel(latest.chikouSpan, precision),
    chikouProjectedIndex: latest.chikouProjectedIndex >= 0 ? latest.chikouProjectedIndex : null,
    series: Object.freeze(series),
    interpretation: "Ichimoku combines trend, momentum and dynamic support/resistance context. Leading spans are calculated now and plotted forward; the current candle's historical cloud is sourced from displacement candles earlier. Chikou is the current close plotted backward. This is a historical diagnostic, not a forecast or standalone trade signal.",
    limitations: "The caller must supply completed candles in chronological order with consistent instrument, timeframe and session boundaries. The module does not validate feed continuity, detect duplicate timestamps, or provide live market data.",
    trace: Object.freeze(["validate-periods-and-ohlc-series", "calculate-tenkan-and-kijun-midpoints", "calculate-leading-senkou-spans", "align-historical-cloud-by-displacement", "plot-chikou-close-backward", "classify-current-price-and-cloud-context"])
  });
}
