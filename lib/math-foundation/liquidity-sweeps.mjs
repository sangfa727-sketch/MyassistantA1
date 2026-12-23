import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const allowed = (value, fields) => {
  if (!plain(value)) fail("INVALID_LIQUIDITY_SWEEP_INPUT", "Input and candles must be plain objects.");
  for (const key of Object.keys(value)) if (!fields.includes(key)) fail("UNEXPECTED_LIQUIDITY_SWEEP_FIELD", "Unexpected field: " + key + ".");
};
const windowSize = (value, field) => {
  if (!Number.isInteger(value) || value < 1 || value > 50) fail("INVALID_LIQUIDITY_SWEEP_WINDOW", field + " must be an integer from 1 to 50.");
};
const price = (value, field, index) => {
  const result = Decimal.from(value);
  if (result.compare("0") <= 0 || result.scale > 12) fail("INVALID_LIQUIDITY_SWEEP_PRICE", field + " at candle " + index + " must be positive and have at most 12 decimal places.");
  return result;
};
const freeze = value => Object.freeze(value);
const display = (value, precision) => value.divide("1", precision).value.toString();

/**
 * Detect wick-through/reclaim events at the latest confirmed swing levels.
 * A level is evaluated only after its right-side pivot confirmation candle.
 */
export function calculateLiquiditySweeps(input = {}) {
  allowed(input, ["candles", "swingLeftBars", "swingRightBars", "precision"]);
  const { candles, swingLeftBars = 2, swingRightBars = 2, precision = 8 } = input;
  windowSize(swingLeftBars, "swingLeftBars");
  windowSize(swingRightBars, "swingRightBars");
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  if (!Array.isArray(candles) || candles.length < swingLeftBars + swingRightBars + 1 || candles.length > 5000) {
    fail("INVALID_LIQUIDITY_SWEEP_SERIES", "Provide enough dense OHLC candles for the swing windows, up to 5000.");
  }
  for (let i = 0; i < candles.length; i += 1) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_LIQUIDITY_SWEEP_SERIES", "Candles cannot be sparse.");
    allowed(candles[i], ["open", "high", "low", "close", "timestamp"]);
  }
  const rows = candles.map((candle, index) => {
    const open = price(candle.open, "open", index);
    const high = price(candle.high, "high", index);
    const low = price(candle.low, "low", index);
    const close = price(candle.close, "close", index);
    if (low.compare(open) > 0 || low.compare(close) > 0 || low.compare(high) > 0 || high.compare(open) < 0 || high.compare(close) < 0) {
      fail("INVALID_LIQUIDITY_SWEEP_OHLC", "Candle " + index + " must satisfy low <= open/close <= high.");
    }
    if (candle.timestamp !== undefined && !(typeof candle.timestamp === "string" && candle.timestamp.length > 0 && candle.timestamp.length <= 64 || Number.isSafeInteger(candle.timestamp) && candle.timestamp >= 0)) {
      fail("INVALID_LIQUIDITY_SWEEP_TIMESTAMP", "timestamp must be a non-empty string or non-negative safe integer.");
    }
    return { open, high, low, close, timestamp: candle.timestamp ?? null };
  });

  const swingHighs = [], swingLows = [], events = [], series = [];
  let activeHigh = null, activeLow = null;
  for (let i = 0; i < rows.length; i += 1) {
    const candle = rows[i];
    const candleEvents = [];

    // A close beyond a level invalidates it as a wick-rejection liquidity level.
    if (activeHigh && !activeHigh.swept && !activeHigh.invalidated && i > activeHigh.confirmedAt) {
      if (candle.close.compare(activeHigh.price) > 0) {
        activeHigh.invalidated = true;
      } else if (candle.high.compare(activeHigh.price) > 0) {
        const event = freeze({
          index: i, type: "LIQUIDITY_SWEEP", liquiditySide: "buy-side",
          direction: "bearish", swingIndex: activeHigh.index,
          level: display(activeHigh.price, precision),
          extreme: display(candle.high, precision),
          close: display(candle.close, precision),
          sweepDistance: display(candle.high.subtract(activeHigh.price), precision),
          rejectionDistance: display(activeHigh.price.subtract(candle.close), precision),
          timestamp: candle.timestamp ?? null
        });
        activeHigh.swept = true;
        candleEvents.push(event);
        events.push(event);
      }
    }

    if (activeLow && !activeLow.swept && !activeLow.invalidated && i > activeLow.confirmedAt) {
      if (candle.close.compare(activeLow.price) < 0) {
        activeLow.invalidated = true;
      } else if (candle.low.compare(activeLow.price) < 0) {
        const event = freeze({
          index: i, type: "LIQUIDITY_SWEEP", liquiditySide: "sell-side",
          direction: "bullish", swingIndex: activeLow.index,
          level: display(activeLow.price, precision),
          extreme: display(candle.low, precision),
          close: display(candle.close, precision),
          sweepDistance: display(activeLow.price.subtract(candle.low), precision),
          rejectionDistance: display(candle.close.subtract(activeLow.price), precision),
          timestamp: candle.timestamp ?? null
        });
        activeLow.swept = true;
        candleEvents.push(event);
        events.push(event);
      }
    }

    // Confirm pivots after checking this candle, preventing same-candle look-ahead.
    const pivotIndex = i - swingRightBars;
    let confirmedHigh = null, confirmedLow = null;
    if (pivotIndex >= swingLeftBars) {
      const pivot = rows[pivotIndex];
      let isHigh = true, isLow = true;
      for (let j = pivotIndex - swingLeftBars; j <= pivotIndex + swingRightBars; j += 1) {
        if (j === pivotIndex) continue;
        if (pivot.high.compare(rows[j].high) <= 0) isHigh = false;
        if (pivot.low.compare(rows[j].low) >= 0) isLow = false;
      }
      if (isHigh) {
        activeHigh = { index: pivotIndex, confirmedAt: i, price: pivot.high, swept: false, invalidated: false };
        swingHighs.push(freeze({ index: pivotIndex, confirmedAt: i, price: display(pivot.high, precision) }));
        confirmedHigh = display(pivot.high, precision);
      }
      if (isLow) {
        activeLow = { index: pivotIndex, confirmedAt: i, price: pivot.low, swept: false, invalidated: false };
        swingLows.push(freeze({ index: pivotIndex, confirmedAt: i, price: display(pivot.low, precision) }));
        confirmedLow = display(pivot.low, precision);
      }
    }
    series.push(freeze({
      index: i, timestamp: candle.timestamp,
      confirmedSwingHigh: confirmedHigh, confirmedSwingLow: confirmedLow,
      liquiditySweep: candleEvents.length === 1 ? candleEvents[0] : null,
      liquiditySweeps: freeze(candleEvents)
    }));
  }

  const summary = freeze({
    buySideSweepCount: events.filter(event => event.liquiditySide === "buy-side").length,
    sellSideSweepCount: events.filter(event => event.liquiditySide === "sell-side").length,
    totalSweepCount: events.length
  });
  return freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.29.0",
    indicator: "Liquidity Sweep Analysis",
    swingLeftBars, swingRightBars, precision,
    latestBuySideSweep: [...events].reverse().find(event => event.liquiditySide === "buy-side") ?? null,
    latestSellSideSweep: [...events].reverse().find(event => event.liquiditySide === "sell-side") ?? null,
    swingHighs: freeze(swingHighs), swingLows: freeze(swingLows),
    events: freeze(events), series: freeze(series), summary,
    methodology: "Uses the latest confirmed strict swing high/low as the active liquidity reference; a wick must penetrate the level and the candle must close back at or inside it; a close beyond the level invalidates it; each level can be swept once; confirmation-candle sweeps are excluded.",
    limitations: "This is an OHLC-based proxy for potential stop-liquidity runs. It does not observe resting orders, actual liquidity, volume, order flow, equal-high/low clusters, or broker-specific execution.",
    trace: freeze(["validate-input-and-dense-ohlc", "confirm-delayed-swing-pivots", "invalidate-levels-on-close-break", "detect-wick-penetration-and-reclaim", "freeze-liquidity-sweep-output"])
  });
}
