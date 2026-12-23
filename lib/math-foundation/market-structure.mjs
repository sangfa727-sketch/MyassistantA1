import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const allowed = (value, fields) => {
  if (!plain(value)) fail("INVALID_MARKET_STRUCTURE_INPUT", "Input and candles must be plain objects.");
  for (const key of Object.keys(value)) if (!fields.includes(key)) fail("UNEXPECTED_MARKET_STRUCTURE_FIELD", "Unexpected field: " + key + ".");
};
const integer = (value, field) => {
  if (!Number.isInteger(value) || value < 1 || value > 50) fail("INVALID_MARKET_STRUCTURE_WINDOW", field + " must be an integer from 1 to 50.");
};
const price = (value, field, index) => {
  const result = Decimal.from(value);
  if (result.compare("0") <= 0 || result.scale > 12) fail("INVALID_MARKET_STRUCTURE_PRICE", field + " at candle " + index + " must be positive and have at most 12 decimal places.");
  return result;
};
const freeze = value => Object.freeze(value);

/**
 * Detect confirmed swing points and close-based BOS/CHoCH events.
 * A pivot is only available after swingRightBars candles have closed.
 * Break checks run before confirming the pivot on the same candle, preventing
 * a newly confirmed pivot from being broken by its own confirmation candle.
 */
export function calculateMarketStructure({ candles, swingLeftBars = 2, swingRightBars = 2, precision = 8 } = {}) {
  allowed({ candles, swingLeftBars, swingRightBars, precision }, ["candles", "swingLeftBars", "swingRightBars", "precision"]);
  integer(swingLeftBars, "swingLeftBars");
  integer(swingRightBars, "swingRightBars");
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  if (!Array.isArray(candles) || candles.length < swingLeftBars + swingRightBars + 1 || candles.length > 5000) {
    fail("INVALID_MARKET_STRUCTURE_SERIES", "Provide enough dense OHLC candles for the swing windows, up to 5000.");
  }
  const rows = candles.map((input, index) => {
    allowed(input, ["open", "high", "low", "close", "timestamp"]);
    const open = price(input.open, "open", index);
    const high = price(input.high, "high", index);
    const low = price(input.low, "low", index);
    const close = price(input.close, "close", index);
    if (low.compare(open) > 0 || low.compare(close) > 0 || low.compare(high) > 0 || high.compare(open) < 0 || high.compare(close) < 0) {
      fail("INVALID_MARKET_STRUCTURE_OHLC", "Candle " + index + " must satisfy low <= open/close <= high.");
    }
    if (input.timestamp !== undefined && !(typeof input.timestamp === "string" && input.timestamp.length > 0 && input.timestamp.length <= 64 || Number.isSafeInteger(input.timestamp) && input.timestamp >= 0)) {
      fail("INVALID_MARKET_STRUCTURE_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { open, high, low, close, timestamp: input.timestamp ?? null };
  });
  for (let i = 0; i < candles.length; i += 1) if (!Object.hasOwn(candles, i)) fail("INVALID_MARKET_STRUCTURE_SERIES", "Candles cannot be sparse.");

  const swingHighs = [], swingLows = [], events = [], series = [];
  let activeHigh = null, activeLow = null, trend = "neutral";
  for (let i = 0; i < rows.length; i += 1) {
    const candle = rows[i];
    let event = null;
    if (activeHigh && !activeHigh.broken && i > activeHigh.confirmedAt && candle.close.compare(activeHigh.price) > 0) {
      const type = trend === "bearish" ? "CHoCH" : "BOS";
      event = freeze({ index: i, type, direction: "bullish", brokenSwingIndex: activeHigh.index, level: activeHigh.price.toString(), close: candle.close.toString(), previousTrend: trend });
      activeHigh.broken = true;
      trend = "bullish";
    } else if (activeLow && !activeLow.broken && i > activeLow.confirmedAt && candle.close.compare(activeLow.price) < 0) {
      const type = trend === "bullish" ? "CHoCH" : "BOS";
      event = freeze({ index: i, type, direction: "bearish", brokenSwingIndex: activeLow.index, level: activeLow.price.toString(), close: candle.close.toString(), previousTrend: trend });
      activeLow.broken = true;
      trend = "bearish";
    }

    const pivotIndex = i - swingRightBars;
    let confirmedHigh = null, confirmedLow = null;
    if (pivotIndex >= swingLeftBars) {
      const pivot = rows[pivotIndex];
      let isHigh = true, isLow = true;
      for (let j = pivotIndex - swingLeftBars; j <= pivotIndex + swingRightBars; j += 1) {
        if (j === pivotIndex) continue;
        // Strict comparisons deliberately ignore tied/plateau pivots.
        if (pivot.high.compare(rows[j].high) <= 0) isHigh = false;
        if (pivot.low.compare(rows[j].low) >= 0) isLow = false;
      }
      if (isHigh) {
        const item = { index: pivotIndex, confirmedAt: i, price: pivot.high, broken: false };
        swingHighs.push(freeze({ index: pivotIndex, confirmedAt: i, price: pivot.high.toString() }));
        activeHigh = item;
        confirmedHigh = pivot.high.toString();
      }
      if (isLow) {
        const item = { index: pivotIndex, confirmedAt: i, price: pivot.low, broken: false };
        swingLows.push(freeze({ index: pivotIndex, confirmedAt: i, price: pivot.low.toString() }));
        activeLow = item;
        confirmedLow = pivot.low.toString();
      }
    }
    if (event) events.push(event);
    series.push(freeze({ index: i, timestamp: candle.timestamp, trend, confirmedSwingHigh: confirmedHigh, confirmedSwingLow: confirmedLow, event }));
  }
  const latest = list => list.length ? list[list.length - 1] : null;
  return freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.27.0", indicator: "Market Structure",
    swingLeftBars, swingRightBars, trend,
    latestSwingHigh: latest(swingHighs), latestSwingLow: latest(swingLows),
    swingHighs: freeze(swingHighs), swingLows: freeze(swingLows), events: freeze(events), series: freeze(series),
    summary: freeze({ swingHighCount: swingHighs.length, swingLowCount: swingLows.length, bosCount: events.filter(item => item.type === "BOS").length, chochCount: events.filter(item => item.type === "CHoCH").length }),
    methodology: "Strict left/right swing pivots; pivot confirmation is delayed by swingRightBars; close must break the latest confirmed unbroken swing; tied pivot plateaus are ignored.",
    trace: freeze(["validate-input-and-dense-ohlc", "confirm-delayed-swing-pivots", "check-close-breaks-before-current-pivot-confirmation", "classify-bos-or-choch", "freeze-structure-output"])
  });
}
