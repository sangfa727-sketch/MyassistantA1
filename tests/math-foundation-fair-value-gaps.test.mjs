import test from "node:test";
import assert from "node:assert/strict";
import { calculateFairValueGaps, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const bullish = [
  { open: "9", high: "10", low: "8", close: "9" },
  { open: "10", high: "12", low: "9", close: "11" },
  { open: "12", high: "13", low: "11", close: "12" },
  { open: "11", high: "12", low: "10.5", close: "11" },
  { open: "10", high: "11", low: "9.5", close: "10" }
];

const bearish = [
  { open: "11", high: "12", low: "10", close: "11" },
  { open: "10", high: "11", low: "9", close: "10" },
  { open: "9", high: "9.5", low: "8", close: "8.5" },
  { open: "9", high: "9.75", low: "8.5", close: "9.5" },
  { open: "10", high: "10.5", low: "9", close: "10" }
];

test("Fair Value Gaps detects bullish three-candle imbalance and tracks partial/full mitigation", () => {
  const result = calculateFairValueGaps({ candles: bullish });
  assert.equal(MATH_FOUNDATION_VERSION, "1.45.0");
  assert.equal(result.version, "1.30.0");
  assert.equal(result.indicator, "Fair Value Gap Analysis");
  assert.deepEqual(result.gaps.map(gap => [gap.index, gap.direction, gap.lower, gap.upper, gap.size, gap.status]), [
    [2, "bullish", "10", "11", "1", "filled"]
  ]);
  assert.equal(result.mitigations[0].index, 3);
  assert.equal(result.mitigations[0].fillPercent, "50");
  assert.equal(result.mitigations[1].index, 4);
  assert.equal(result.mitigations[1].fillPercent, "100");
  assert.deepEqual(result.summary, { bullishGapCount: 1, bearishGapCount: 0, totalGapCount: 1, activeCount: 0, partiallyFilledCount: 0, filledCount: 1 });
});

test("Fair Value Gaps detects bearish imbalance and measures upward mitigation", () => {
  const result = calculateFairValueGaps({ candles: bearish });
  assert.deepEqual(result.gaps.map(gap => [gap.index, gap.direction, gap.lower, gap.upper, gap.status]), [
    [2, "bearish", "9.5", "10", "filled"]
  ]);
  assert.deepEqual(result.mitigations.map(event => [event.index, event.fillPercent]), [[3, "50"], [4, "100"]]);
});

test("Fair Value Gaps excludes equal boundaries and applies an absolute minimum gap filter", () => {
  const equal = [
    { open: "9", high: "10", low: "8", close: "9" },
    { open: "10", high: "12", low: "9", close: "11" },
    { open: "10", high: "11", low: "10", close: "10.5" }
  ];
  assert.equal(calculateFairValueGaps({ candles: equal }).gaps.length, 0);
  assert.equal(calculateFairValueGaps({ candles: bullish.slice(0, 3), minGap: "1.1" }).gaps.length, 0);
  assert.equal(calculateFairValueGaps({ candles: bullish.slice(0, 3), minGap: "1" }).gaps.length, 1);
});

test("Fair Value Gaps does not count an exact boundary touch as mitigation", () => {
  const data = [...bullish.slice(0, 3), { open: "11", high: "12", low: "11", close: "11.5" }];
  const result = calculateFairValueGaps({ candles: data });
  assert.equal(result.gaps[0].status, "active");
  assert.equal(result.mitigations.length, 0);
});

test("Fair Value Gaps does not mitigate on the formation candle and reports active gaps", () => {
  const result = calculateFairValueGaps({ candles: bullish.slice(0, 3) });
  assert.equal(result.gaps[0].status, "active");
  assert.equal(result.gaps[0].firstMitigationAt, null);
  assert.equal(result.gaps[0].maxFillPercent, "0");
  assert.equal(result.mitigations.length, 0);
  assert.equal(result.series[2].newGaps[0], 2);
});

test("Fair Value Gaps mitigation is monotonic and only emits increased fill progress", () => {
  const data = [
    ...bullish.slice(0, 3),
    { open: "11", high: "12", low: "10.8", close: "11.5" },
    { open: "11", high: "12", low: "10.9", close: "11.2" },
    { open: "10.5", high: "11", low: "10.4", close: "10.6" }
  ];
  const result = calculateFairValueGaps({ candles: data });
  assert.deepEqual(result.mitigations.map(event => [event.index, event.fillPercent]), [[3, "20"], [5, "60"]]);
  assert.equal(result.gaps[0].status, "partially-filled");
  assert.equal(result.gaps[0].maxFillPercent, "60");
});

test("Fair Value Gaps output is deterministic, immutable and does not mutate input", () => {
  const input = structuredClone(bullish);
  const before = JSON.stringify(input);
  const first = calculateFairValueGaps({ candles: input, precision: 4 });
  assert.deepEqual(calculateFairValueGaps({ candles: input, precision: 4 }), first);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.gaps), true);
  assert.equal(Object.isFrozen(first.gaps[0]), true);
  assert.equal(Object.isFrozen(first.series[0].newGaps), true);
});

test("Fair Value Gaps rejects malformed input, invalid filters, sparse data and invalid OHLC", () => {
  assert.throws(() => calculateFairValueGaps(null), { code: "INVALID_FAIR_VALUE_GAP_INPUT" });
  assert.throws(() => calculateFairValueGaps({ candles: bullish, extra: true }), { code: "UNEXPECTED_FAIR_VALUE_GAP_FIELD" });
  assert.throws(() => calculateFairValueGaps({ candles: bullish.slice(0, 2) }), { code: "INVALID_FAIR_VALUE_GAP_SERIES" });
  assert.throws(() => calculateFairValueGaps({ candles: new Array(3) }), { code: "INVALID_FAIR_VALUE_GAP_SERIES" });
  assert.throws(() => calculateFairValueGaps({ candles: bullish, minGap: "-1" }), { code: "INVALID_FAIR_VALUE_GAP_MINIMUM" });
  assert.throws(() => calculateFairValueGaps({ candles: bullish, precision: 13 }), { code: "INVALID_PRECISION" });
  assert.throws(() => calculateFairValueGaps({ candles: [{ ...bullish[0], low: "11" }, ...bullish.slice(1)] }), { code: "INVALID_FAIR_VALUE_GAP_OHLC" });
  assert.throws(() => calculateFairValueGaps({ candles: [{ ...bullish[0], timestamp: -1 }, ...bullish.slice(1)] }), { code: "INVALID_FAIR_VALUE_GAP_TIMESTAMP" });
});
