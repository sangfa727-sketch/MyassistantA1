import { Decimal, MathFoundationError } from "./decimal.mjs";
import { calculateMarketStructure } from "./market-structure.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const display = (value, precision) => value.divide("1", precision).value.toString();

/**
 * Derive candidate order blocks from confirmed close-based BOS/CHoCH events.
 * Bullish: last bearish candle after the broken swing and before the break.
 * Bearish: last bullish candle in the same interval.
 * Full candle range is the zone; later wick penetration measures mitigation.
 * A close beyond the distal zone edge invalidates the block.
 */
export function calculateOrderBlocks(input = {}) {
  if (!plain(input)) fail("INVALID_ORDER_BLOCK_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) {
    if (!["candles", "swingLeftBars", "swingRightBars", "precision"].includes(key)) {
      fail("UNEXPECTED_ORDER_BLOCK_FIELD", "Unexpected field: " + key + ".");
    }
  }
  const { candles, swingLeftBars = 2, swingRightBars = 2, precision = 8 } = input;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) {
    fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  }

  const structure = calculateMarketStructure({ candles, swingLeftBars, swingRightBars, precision });
  const rows = candles.map((candle, index) => ({
    open: Decimal.from(candle.open), high: Decimal.from(candle.high),
    low: Decimal.from(candle.low), close: Decimal.from(candle.close),
    timestamp: candle.timestamp ?? null, index
  }));
  const blocks = [];
  const events = [];
  const series = rows.map(row => ({ index: row.index, timestamp: row.timestamp, newOrderBlocks: [], mitigations: [], invalidations: [] }));

  for (const structureEvent of structure.events) {
    const opposing = structureEvent.direction === "bullish" ? "bearish" : "bullish";
    let origin = null;
    for (let i = structureEvent.brokenSwingIndex + 1; i < structureEvent.index; i += 1) {
      const candle = rows[i];
      const isOpposing = opposing === "bearish"
        ? candle.close.compare(candle.open) < 0
        : candle.close.compare(candle.open) > 0;
      if (isOpposing) origin = candle;
    }
    if (!origin) continue;
    const block = {
      id: blocks.length, index: origin.index, direction: structureEvent.direction,
      structureEventIndex: structureEvent.index, structureEventType: structureEvent.type,
      brokenSwingIndex: structureEvent.brokenSwingIndex,
      lower: origin.low, upper: origin.high, size: origin.high.subtract(origin.low),
      maxFill: Decimal.from("0"), firstMitigationAt: null, status: "active",
      timestamp: origin.timestamp
    };
    blocks.push(block);
    series[structureEvent.index].newOrderBlocks.push(block.id);
    events.push({ index: structureEvent.index, blockId: block.id, type: "order-block-confirmed", direction: block.direction, originIndex: block.index, structureEventType: block.structureEventType });
  }

  for (let i = 0; i < rows.length; i += 1) {
    const candle = rows[i];
    for (const block of blocks) {
      if (block.status === "mitigated" || block.status === "invalidated" || i <= block.structureEventIndex) continue;
      const invalidated = block.direction === "bullish"
        ? candle.close.compare(block.lower) < 0
        : candle.close.compare(block.upper) > 0;
      const penetration = block.direction === "bullish"
        ? block.upper.subtract(candle.low)
        : candle.high.subtract(block.lower);
      if (penetration.compare("0") > 0) {
        const bounded = penetration.compare(block.size) > 0 ? block.size : penetration;
        const fill = bounded.divide(block.size, 12).value;
        if (fill.compare(block.maxFill) > 0) {
          block.maxFill = fill;
          if (block.firstMitigationAt === null) block.firstMitigationAt = i;
          block.status = fill.compare("1") >= 0 ? "mitigated" : "partially-mitigated";
          const event = freeze({
            index: i, blockId: block.id, direction: block.direction,
            fillPercent: display(fill.multiply("100"), precision),
            status: block.status, timestamp: candle.timestamp
          });
          events.push({ index: i, blockId: block.id, type: "order-block-mitigation", direction: block.direction, fillPercent: event.fillPercent, status: event.status });
          series[i].mitigations.push(event);
        }
      }
      // Preserve wick-fill evidence even when this same candle closes beyond the zone.
      if (invalidated) {
        block.status = "invalidated";
        const event = freeze({
          index: i, blockId: block.id, direction: block.direction,
          close: display(candle.close, precision), timestamp: candle.timestamp,
          reason: "close-beyond-distal-zone-boundary"
        });
        events.push({ index: i, blockId: block.id, type: "order-block-invalidated", direction: block.direction });
        series[i].invalidations.push(event);
      }
    }
  }

  const output = blocks.map(block => freeze({
    id: block.id, index: block.index, direction: block.direction,
    structureEventIndex: block.structureEventIndex, structureEventType: block.structureEventType,
    brokenSwingIndex: block.brokenSwingIndex,
    lower: display(block.lower, precision), upper: display(block.upper, precision),
    size: display(block.size, precision), maxFillPercent: display(block.maxFill.multiply("100"), precision),
    firstMitigationAt: block.firstMitigationAt, status: block.status, timestamp: block.timestamp
  }));
  const bullishBlocks = output.filter(block => block.direction === "bullish");
  const bearishBlocks = output.filter(block => block.direction === "bearish");
  const latest = list => list.length ? list[list.length - 1] : null;
  const summary = freeze({
    bullishCount: bullishBlocks.length, bearishCount: bearishBlocks.length, totalCount: output.length,
    activeCount: output.filter(block => block.status === "active").length,
    partiallyMitigatedCount: output.filter(block => block.status === "partially-mitigated").length,
    mitigatedCount: output.filter(block => block.status === "mitigated").length,
    invalidatedCount: output.filter(block => block.status === "invalidated").length
  });
  return freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.31.0",
    indicator: "Order Block Analysis", precision, swingLeftBars, swingRightBars,
    marketStructureVersion: structure.version, trend: structure.trend,
    latestBullishOrderBlock: latest(bullishBlocks), latestBearishOrderBlock: latest(bearishBlocks),
    orderBlocks: freeze(output), bullishOrderBlocks: freeze(bullishBlocks), bearishOrderBlocks: freeze(bearishBlocks),
    events: freeze(events.map(event => freeze(event))),
    series: freeze(series.map(item => freeze({
      ...item, newOrderBlocks: freeze(item.newOrderBlocks),
      mitigations: freeze(item.mitigations), invalidations: freeze(item.invalidations)
    }))),
    summary,
    methodology: "An order block is the most recent opposing-direction candle strictly between a confirmed swing and a later close-based BOS/CHoCH. The full candle range defines the zone. Later wick penetration measures maximum mitigation; a close beyond the distal boundary invalidates the block.",
    limitations: "OHLC-derived heuristic only. It cannot verify institutional orders, resting liquidity, order flow, volume-at-price, execution probability, or broker-specific fills. Results depend on swing settings, candle feed, session boundaries and chronological input. Order blocks are not standalone trade signals.",
    trace: freeze(["validate-input-through-market-structure-engine", "detect-confirmed-close-based-structure-breaks", "select-last-opposing-candle-before-break", "track-later-wick-mitigation-and-close-invalidation", "freeze-order-block-output"])
  });
}
