import { Decimal, MathFoundationError } from "./decimal.mjs";
import { calculateMarketStructure } from "./market-structure.mjs";
import { calculateLiquiditySweeps } from "./liquidity-sweeps.mjs";
import { calculateFairValueGaps } from "./fair-value-gaps.mjs";
import { calculateOrderBlocks } from "./order-blocks.mjs";
import { calculateTradeRiskReward } from "./trading-risk.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const latest = list => list.length ? list[list.length - 1] : null;
const active = item => item && ["active", "partially-mitigated", "partially-filled"].includes(item.status);
const overlaps = (a, b) => Decimal.from(a.lower).compare(b.upper) <= 0 && Decimal.from(b.lower).compare(a.upper) <= 0;

/**
 * Combine close-confirmed structure, reclaimed liquidity sweeps, active FVGs
 * and active order blocks into transparent directional evidence scores.
 * This is confluence analysis, not a trade-entry or profitability signal.
 */
export function analyzeFxConfluence(input = {}) {
  if (!plain(input)) fail("INVALID_FX_CONFLUENCE_INPUT", "Input must be a plain object.");
  const allowedFields = ["candles", "swingLeftBars", "swingRightBars", "minGap", "precision", "sweepLookbackBars", "zoneLookbackBars", "minScore", "tradePlan"];
  for (const key of Object.keys(input)) if (!allowedFields.includes(key)) fail("UNEXPECTED_FX_CONFLUENCE_FIELD", "Unexpected field: " + key + ".");
  const {
    candles, swingLeftBars = 2, swingRightBars = 2, minGap = "0", precision = 8,
    sweepLookbackBars = 20, zoneLookbackBars = 100, minScore = 4, tradePlan
  } = input;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  if (!Number.isInteger(sweepLookbackBars) || sweepLookbackBars < 1 || sweepLookbackBars > 5000) fail("INVALID_FX_CONFLUENCE_LOOKBACK", "sweepLookbackBars must be an integer from 1 to 5000.");
  if (!Number.isInteger(zoneLookbackBars) || zoneLookbackBars < 1 || zoneLookbackBars > 5000) fail("INVALID_FX_CONFLUENCE_LOOKBACK", "zoneLookbackBars must be an integer from 1 to 5000.");
  if (!Number.isInteger(minScore) || minScore < 1 || minScore > 9) fail("INVALID_FX_CONFLUENCE_SCORE", "minScore must be an integer from 1 to 9.");

  const settings = { candles, swingLeftBars, swingRightBars, precision };
  const structure = calculateMarketStructure(settings);
  const sweeps = calculateLiquiditySweeps(settings);
  const gaps = calculateFairValueGaps({ candles, minGap, precision });
  const blocks = calculateOrderBlocks(settings);
  const lastIndex = candles.length - 1;
  const lastCandle = candles[lastIndex];
  const lastStructureEvent = latest(structure.events);
  const recentSweeps = directions => directions.map(direction => latest(sweeps.events.filter(event => event.direction === direction && lastIndex - event.index <= sweepLookbackBars)));
  const recentBlocks = blocks.orderBlocks.filter(item => active(item) && lastIndex - item.structureEventIndex <= zoneLookbackBars);
  const recentGaps = gaps.gaps.filter(item => active(item) && lastIndex - item.index <= zoneLookbackBars);

  const directions = ["bullish", "bearish"];
  const results = directions.map(direction => {
    const evidence = [];
    let score = 0;
    const add = (points, code, detail) => {
      if (points > 0) { score += points; evidence.push(freeze({ code, points, detail })); }
    };
    if (structure.trend === direction) add(2, "structure-trend", "Confirmed market-structure trend aligns.");
    if (lastStructureEvent?.direction === direction) add(1, "latest-structure-break", "Latest close-based BOS/CHoCH aligns.");
    const recentSweep = latest(sweeps.events.filter(event => event.direction === direction && lastIndex - event.index <= sweepLookbackBars));
    if (recentSweep) add(2, "recent-liquidity-sweep", "Recent wick-through/reclaim sweep aligns.");
    const block = latest(recentBlocks.filter(item => item.direction === direction));
    const gap = latest(recentGaps.filter(item => item.direction === direction));
    if (block) add(2, "active-order-block", "A recent active or partially mitigated order block exists.");
    if (gap) add(1, "active-fair-value-gap", "A recent active or partially filled fair value gap exists.");
    const zoneOverlap = Boolean(block && gap && overlaps(block, gap));
    if (zoneOverlap) add(1, "ob-fvg-overlap", "Order-block and fair-value-gap price zones overlap.");
    return freeze({
      direction, score, maxScore: 9,
      quality: score >= 7 ? "strong-confluence" : score >= 4 ? "moderate-confluence" : score >= 2 ? "limited-confluence" : "no-confluence",
      evidence: freeze(evidence), orderBlock: block, fairValueGap: gap, zonesOverlap: zoneOverlap
    });
  });
  const bullish = results[0], bearish = results[1];
  const difference = Math.abs(bullish.score - bearish.score);
  const leader = bullish.score > bearish.score ? bullish : bearish;
  const bias = leader.score >= minScore && difference >= 2 ? leader.direction : "neutral";
  const conflicts = bullish.score > 0 && bearish.score > 0;
  let riskReward = null;
  if (tradePlan !== undefined) {
    if (!plain(tradePlan)) fail("INVALID_FX_CONFLUENCE_TRADE_PLAN", "tradePlan must be a plain object.");
    const fields = ["direction", "entryPrice", "stopLossPrice", "takeProfitPrice", "valuePerPriceUnit"];
    for (const key of Object.keys(tradePlan)) if (!fields.includes(key)) fail("UNEXPECTED_FX_CONFLUENCE_TRADE_PLAN_FIELD", "Unexpected tradePlan field: " + key + ".");
    if (!["long", "short"].includes(tradePlan.direction)) fail("INVALID_TRADE_DIRECTION", "tradePlan.direction must be long or short.");
    riskReward = calculateTradeRiskReward({
      ...tradePlan, precision
    });
  }
  const planDirection = tradePlan?.direction === "long" ? "bullish" : tradePlan?.direction === "short" ? "bearish" : null;
  const planAlignment = planDirection === null ? null : bias === "neutral" ? "unconfirmed" : planDirection === bias ? "aligned" : "opposed";
  const summary = freeze({
    bias, bullishScore: bullish.score, bearishScore: bearish.score, scoreDifference: difference,
    conflictsPresent: conflicts, minScore, latestClose: Decimal.from(lastCandle.close).toString(),
    recentSweepDirections: freeze(recentSweeps(directions).filter(Boolean).map(event => event.direction))
  });
  return freeze({
    ok: true, engine: "decimal-bigint-v1", version: "1.32.0",
    analysis: "FX Confluence Analysis", precision, swingLeftBars, swingRightBars,
    sweepLookbackBars, zoneLookbackBars, summary,
    bullish, bearish, riskReward, tradePlanAlignment: planAlignment,
    components: freeze({
      marketStructure: freeze({ trend: structure.trend, latestEvent: lastStructureEvent, eventCount: structure.events.length }),
      liquiditySweeps: freeze({ recentBullishEvent: latest(sweeps.events.filter(event => event.direction === "bullish" && lastIndex - event.index <= sweepLookbackBars)), recentBearishEvent: latest(sweeps.events.filter(event => event.direction === "bearish" && lastIndex - event.index <= sweepLookbackBars)), totalEvents: sweeps.events.length }),
      fairValueGaps: freeze({ activeCount: recentGaps.length, latestBullish: latest(recentGaps.filter(item => item.direction === "bullish")), latestBearish: latest(recentGaps.filter(item => item.direction === "bearish")) }),
      orderBlocks: freeze({ activeCount: recentBlocks.length, latestBullish: latest(recentBlocks.filter(item => item.direction === "bullish")), latestBearish: latest(recentBlocks.filter(item => item.direction === "bearish")) })
    }),
    methodology: "Transparent weighted evidence: structure trend 2, latest structure break 1, recent liquidity sweep 2, recent active order block 2, recent active FVG 1, overlapping OB/FVG zones 1. Scores are directional evidence counts, not calibrated probabilities. Bias requires minScore and a score lead of at least 2; otherwise it is neutral.",
    limitations: "OHLC-derived heuristics only. This engine does not observe actual resting orders, volume/order flow, spread, slippage, broker fills, news or multi-timeframe context. It does not generate an entry price, stop or target. Any supplied tradePlan is evaluated separately for gross reward/risk and is not evidence that a setup is valid. Backtesting and out-of-sample validation are required before operational use.",
    trace: freeze(["validate-confluence-options", "calculate-structure-sweeps-fvg-and-order-blocks", "filter-recent-active-evidence", "score-bullish-and-bearish-confluence", "resolve-bias-and-conflicts", "optionally-evaluate-explicit-trade-plan", "freeze-analysis-output"])
  });
}
