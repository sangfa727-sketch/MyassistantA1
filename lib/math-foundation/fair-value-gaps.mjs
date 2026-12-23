import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const allowed = (value, fields) => {
  if (!plain(value)) fail("INVALID_FAIR_VALUE_GAP_INPUT", "Input and candles must be plain objects.");
  for (const key of Object.keys(value)) if (!fields.includes(key)) fail("UNEXPECTED_FAIR_VALUE_GAP_FIELD", "Unexpected field: " + key + ".");
};
const price = (value, field, index) => {
  const result = Decimal.from(value);
  if (result.compare("0") <= 0 || result.scale > 12) fail("INVALID_FAIR_VALUE_GAP_PRICE", field + " at candle " + index + " must be positive and have at most 12 decimal places.");
  return result;
};
const freeze = value => Object.freeze(value);
const display = (value, precision) => value.divide("1", precision).value.toString();

/**
 * Detect three-candle fair value gaps and track subsequent wick-based mitigation.
 * Bullish gap: candle[i].low > candle[i-2].high.
 * Bearish gap: candle[i].high < candle[i-2].low.
 * A gap is never mitigated by its own formation candle.
 * minGap is an absolute price-distance filter, not a pip or percentage value.
 * Fill percentage is the maximum wick penetration divided by the original gap size.
 */
export function calculateFairValueGaps(input = {}) {
  allowed(input, ["candles", "minGap", "precision"]);
  const { candles, minGap = "0", precision = 8 } = input;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  const minimum = Decimal.from(minGap);
  if (minimum.compare("0") < 0 || minimum.scale > 12) fail("INVALID_FAIR_VALUE_GAP_MINIMUM", "minGap must be non-negative and have at most 12 decimal places.");
  if (!Array.isArray(candles) || candles.length < 3 || candles.length > 5000) {
    fail("INVALID_FAIR_VALUE_GAP_SERIES", "Provide at least three dense OHLC candles, up to 5000.");
  }
  for (let i = 0; i < candles.length; i += 1) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_FAIR_VALUE_GAP_SERIES", "Candles cannot be sparse.");
    allowed(candles[i], ["open", "high", "low", "close", "timestamp"]);
  }
  const rows = candles.map((candle, index) => {
    const open = price(candle.open, "open", index);
    const high = price(candle.high, "high", index);
    const low = price(candle.low, "low", index);
    const close = price(candle.close, "close", index);
    if (low.compare(open) > 0 || low.compare(close) > 0 || low.compare(high) > 0 || high.compare(open) < 0 || high.compare(close) < 0) {
      fail("INVALID_FAIR_VALUE_GAP_OHLC", "Candle " + index + " must satisfy low <= open/close <= high.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_FAIR_VALUE_GAP_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { open, high, low, close, timestamp: candle.timestamp ?? null };
  });

  const gaps = [], mitigations = [], series = rows.map((row, index) => ({
    index, timestamp: row.timestamp, newGaps: [], mitigations: []
  }));

  for (let i = 0; i < rows.length; i += 1) {
    const candle = rows[i];

    // Only candles after formation can mitigate an existing gap.
    for (const gap of gaps) {
      if (gap.status === "filled" || i <= gap.index) continue;
      const penetration = gap.direction === "bullish"
        ? gap.upper.subtract(candle.low)
        : candle.high.subtract(gap.lower);
      if (penetration.compare("0") <= 0) continue;
      const bounded = penetration.compare(gap.size) > 0 ? gap.size : penetration;
      const fill = bounded.divide(gap.size, 12).value;
      if (fill.compare(gap.maxFill) <= 0) continue;
      gap.maxFill = fill;
      if (gap.firstMitigationAt === null) gap.firstMitigationAt = i;
      gap.status = fill.compare("1") >= 0 ? "filled" : "partially-filled";
      const event = freeze({
        index: i, gapIndex: gap.index, direction: gap.direction,
        fillPercent: display(fill.multiply("100"), precision),
        status: gap.status, timestamp: candle.timestamp
      });
      mitigations.push(event);
      series[i].mitigations.push(event);
    }

    if (i < 2) continue;
    const first = rows[i - 2];
    let gap = null;
    if (candle.low.compare(first.high) > 0) {
      const size = candle.low.subtract(first.high);
      if (size.compare(minimum) >= 0 && size.compare("0") > 0) {
        gap = {
          index: i, firstCandleIndex: i - 2, middleCandleIndex: i - 1,
          direction: "bullish", lower: first.high, upper: candle.low,
          size, maxFill: Decimal.from("0"), firstMitigationAt: null,
          status: "active", timestamp: candle.timestamp
        };
      }
    } else if (candle.high.compare(first.low) < 0) {
      const size = first.low.subtract(candle.high);
      if (size.compare(minimum) >= 0 && size.compare("0") > 0) {
        gap = {
          index: i, firstCandleIndex: i - 2, middleCandleIndex: i - 1,
          direction: "bearish", lower: candle.high, upper: first.low,
          size, maxFill: Decimal.from("0"), firstMitigationAt: null,
          status: "active", timestamp: candle.timestamp
        };
      }
    }
    if (gap) {
      gaps.push(gap);
      series[i].newGaps.push(gap.index);
    }
  }

  const outputGaps = gaps.map(gap => freeze({
    index: gap.index, firstCandleIndex: gap.firstCandleIndex, middleCandleIndex: gap.middleCandleIndex,
    direction: gap.direction, lower: display(gap.lower, precision), upper: display(gap.upper, precision),
    size: display(gap.size, precision), maxFillPercent: display(gap.maxFill.multiply("100"), precision),
    firstMitigationAt: gap.firstMitigationAt, status: gap.status, timestamp: gap.timestamp
  }));
  const bullishGaps = outputGaps.filter(gap => gap.direction === "bullish");
  const bearishGaps = outputGaps.filter(gap => gap.direction === "bearish");
  const summary = freeze({
    bullishGapCount: bullishGaps.length, bearishGapCount: bearishGaps.length,
    totalGapCount: outputGaps.length,
    activeCount: outputGaps.filter(gap => gap.status === "active").length,
    partiallyFilledCount: outputGaps.filter(gap => gap.status === "partially-filled").length,
    filledCount: outputGaps.filter(gap => gap.status === "filled").length
  });
  return freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.30.0",
    indicator: "Fair Value Gap Analysis", precision, minGap: minimum.toString(),
    latestBullishGap: [...bullishGaps].reverse()[0] ?? null,
    latestBearishGap: [...bearishGaps].reverse()[0] ?? null,
    gaps: freeze(outputGaps), bullishGaps: freeze(bullishGaps), bearishGaps: freeze(bearishGaps),
    mitigations: freeze(mitigations),
    series: freeze(series.map(item => freeze({ ...item, newGaps: freeze(item.newGaps), mitigations: freeze(item.mitigations) }))),
    summary,
    methodology: "Three-candle imbalance: bullish when the third candle low is above the first candle high; bearish when the third candle high is below the first candle low. Later candle wicks measure maximum penetration into the zone; the formation candle is excluded.",
    limitations: "OHLC-based gap and mitigation proxy only. It does not establish institutional orders, actual liquidity, execution probability, or a standalone trade signal. Candle data must be chronologically ordered and gaps may be affected by feed/session differences.",
    trace: freeze(["validate-input-and-dense-ohlc", "detect-three-candle-imbalances", "track-later-wick-mitigation", "classify-gap-fill-state", "freeze-fair-value-gap-output"])
  });
}
