import test from "node:test";
import assert from "node:assert/strict";
import { classifyFxMarketRegime } from "../lib/math-foundation/fx-market-regime.mjs";

function series(count, mode = "flat") {
  return Array.from({ length: count }, (_, i) => {
    const center = mode === "up" ? 100 + i * 0.8 : mode === "down" ? 200 - i * 0.8 : 100;
    const spread = mode === "volatile" && i > count - 5 ? 4 : 0.5;
    return { open: String(center - 0.1), high: String(center + spread), low: String(center - spread), close: String(center + 0.1), timestamp: Date.UTC(2026, 0, 1) + i * 60_000 };
  });
}

test("classifies a low directional-strength market as ranging", () => {
  const result = classifyFxMarketRegime({ candles: series(40), adxPeriod: 5, atrPeriod: 5 });
  assert.equal(result.version, "1.36.0");
  assert.equal(result.marketRegime, "ranging");
  assert.equal(result.trend.direction, "neutral");
  assert.ok(result.volatility.state);
  assert.ok(Object.isFrozen(result));
});

test("classifies persistent directional movement as a trend", () => {
  const result = classifyFxMarketRegime({ candles: series(50, "up"), adxPeriod: 5, atrPeriod: 5 });
  assert.equal(result.marketRegime, "trending-bullish");
  assert.equal(result.trend.direction, "bullish");
  assert.equal(result.combinedRegime, "trending-bullish-" + result.volatility.state);
});

test("directional and volatility dimensions are reported independently", () => {
  const result = classifyFxMarketRegime({ candles: series(50, "down"), adxPeriod: 5, atrPeriod: 5 });
  assert.equal(result.marketRegime, "trending-bearish");
  assert.equal(result.trend.direction, "bearish");
  assert.ok(["expanding", "contracting", "stable", "insufficient-baseline"].includes(result.volatility.state));
});

test("rejects unknown fields, sparse candles, invalid periods and short baselines", () => {
  assert.throws(() => classifyFxMarketRegime({ candles: series(40), unknown: true }), { code: "UNEXPECTED_FX_REGIME_FIELD" });
  const sparse = series(40); delete sparse[3];
  assert.throws(() => classifyFxMarketRegime({ candles: sparse, adxPeriod: 5, atrPeriod: 5 }), { code: "INVALID_FX_REGIME_CANDLES" });
  assert.throws(() => classifyFxMarketRegime({ candles: series(40), adxPeriod: 1 }), { code: "INVALID_FX_REGIME_PERIOD" });
  assert.throws(() => classifyFxMarketRegime({ candles: series(10), adxPeriod: 5, atrPeriod: 5 }), { code: "INVALID_FX_REGIME_CANDLES" });
});

test("rejects malformed OHLC through the shared indicator validators", () => {
  const candles = series(40);
  candles[10] = { ...candles[10], low: "999" };
  assert.throws(() => classifyFxMarketRegime({ candles, adxPeriod: 5, atrPeriod: 5 }), { code: "INVALID_ADX_OHLC" });
});

test("is deterministic and does not mutate caller candles", () => {
  const candles = series(40, "up");
  const before = JSON.stringify(candles);
  const first = classifyFxMarketRegime({ candles, adxPeriod: 5, atrPeriod: 5 });
  const second = classifyFxMarketRegime({ candles, adxPeriod: 5, atrPeriod: 5 });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(candles), before);
});

test("volatility expansion does not imply bullish or bearish direction", () => {
  const result = classifyFxMarketRegime({ candles: series(50, "volatile"), adxPeriod: 5, atrPeriod: 5 });
  assert.ok(["bullish", "bearish", "neutral"].includes(result.trend.direction));
  assert.ok(["expanding", "contracting", "stable", "insufficient-baseline"].includes(result.volatility.state));
  assert.match(result.interpretation, /does not imply direction/);
});
