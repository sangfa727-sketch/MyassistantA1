import test from "node:test";
import assert from "node:assert/strict";
import { calculateOrderBlocks, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const bullish = [
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "10", high: "12", low: "9", close: "11" },
  { open: "10", high: "11", low: "9", close: "10" },
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "11", high: "13", low: "10", close: "12.5" },
  { open: "11", high: "11.5", low: "9", close: "10.5" },
  { open: "9", high: "10", low: "7.5", close: "8.5" }
];
const bearish = [
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "9", high: "11", low: "7", close: "8" },
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "10", high: "11", low: "9", close: "10" },
  { open: "7", high: "9", low: "6", close: "6.5" },
  { open: "8", high: "10", low: "7", close: "9" },
  { open: "11", high: "12", low: "10", close: "11.5" }
];

test("Order Blocks derives bullish block from the last bearish candle before bullish BOS", () => {
  const result = calculateOrderBlocks({ candles: bullish, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(MATH_FOUNDATION_VERSION, "1.31.0");
  assert.equal(result.version, "1.31.0");
  assert.equal(result.indicator, "Order Block Analysis");
  assert.deepEqual(result.orderBlocks.map(block => [block.index, block.direction, block.structureEventIndex, block.lower, block.upper]), [[3, "bullish", 4, "8", "10"]]);
  assert.equal(result.orderBlocks[0].status, "invalidated");
  assert.equal(result.orderBlocks[0].firstMitigationAt, 5);
  assert.equal(result.orderBlocks[0].maxFillPercent, "100");
  assert.equal(result.summary.invalidatedCount, 1);
});

test("Order Blocks derives bearish block from the last bullish candle before bearish BOS", () => {
  const result = calculateOrderBlocks({ candles: bearish, swingLeftBars: 1, swingRightBars: 1 });
  assert.deepEqual(result.orderBlocks.map(block => [block.index, block.direction, block.structureEventIndex, block.lower, block.upper]), [[3, "bearish", 4, "9", "11"]]);
  assert.equal(result.orderBlocks[0].status, "invalidated");
  assert.equal(result.orderBlocks[0].firstMitigationAt, 5);
});

test("Order Blocks tracks active and partial mitigation without reducing maximum fill", () => {
  const data = [...bullish.slice(0, 5), { open: "11", high: "12", low: "9", close: "11" }, { open: "11", high: "12", low: "9.5", close: "11" }];
  const result = calculateOrderBlocks({ candles: data, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.orderBlocks[0].status, "partially-mitigated");
  assert.equal(result.orderBlocks[0].maxFillPercent, "50");
  assert.deepEqual(result.events.filter(event => event.type === "order-block-mitigation").map(event => [event.index, event.fillPercent]), [[5, "50"]]);
});

test("Order Blocks ignores wick-only distal breaches and invalidates only on a close beyond zone", () => {
  const data = [...bullish.slice(0, 5), { open: "9", high: "10", low: "7", close: "8.5" }];
  const result = calculateOrderBlocks({ candles: data, swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.orderBlocks[0].status, "mitigated");
  assert.equal(result.orderBlocks[0].maxFillPercent, "100");
  assert.equal(result.series[5].invalidations.length, 0);
});

test("Order Blocks does not mitigate on formation or structure-break candle", () => {
  const result = calculateOrderBlocks({ candles: bullish.slice(0, 5), swingLeftBars: 1, swingRightBars: 1 });
  assert.equal(result.orderBlocks[0].status, "active");
  assert.equal(result.orderBlocks[0].firstMitigationAt, null);
  assert.equal(result.series[3].mitigations.length, 0);
  assert.equal(result.series[4].mitigations.length, 0);
});

test("Order Blocks output is deterministic, immutable and does not mutate candles", () => {
  const input = structuredClone(bullish), before = JSON.stringify(bullish);
  const first = calculateOrderBlocks({ candles: input, swingLeftBars: 1, swingRightBars: 1, precision: 4 });
  assert.deepEqual(calculateOrderBlocks({ candles: input, swingLeftBars: 1, swingRightBars: 1, precision: 4 }), first);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.orderBlocks), true);
  assert.equal(Object.isFrozen(first.orderBlocks[0]), true);
  assert.equal(Object.isFrozen(first.series[0].newOrderBlocks), true);
});

test("Order Blocks rejects malformed inputs and delegates strict OHLC validation", () => {
  assert.throws(() => calculateOrderBlocks(null), { code: "INVALID_ORDER_BLOCK_INPUT" });
  assert.throws(() => calculateOrderBlocks({ candles: bullish, unknown: true }), { code: "UNEXPECTED_ORDER_BLOCK_FIELD" });
  assert.throws(() => calculateOrderBlocks({ candles: bullish, precision: 13 }), { code: "INVALID_PRECISION" });
  assert.throws(() => calculateOrderBlocks({ candles: bullish.slice(0, 2), swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_SERIES" });
  assert.throws(() => calculateOrderBlocks({ candles: [{ ...bullish[0], low: "11" }, ...bullish.slice(1)], swingLeftBars: 1, swingRightBars: 1 }), { code: "INVALID_MARKET_STRUCTURE_OHLC" });
});
