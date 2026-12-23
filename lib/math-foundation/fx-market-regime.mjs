import { MathFoundationError } from "./decimal.mjs";
import { calculateADX } from "./adx.mjs";
import { calculateATR } from "./atr.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * Classify the latest completed OHLC window using Wilder ADX/DMI and ATR.
 * ADX defines trend strength, DMI defines direction, and ATR compares current
 * volatility with its own prior smoothed baseline. This is descriptive, not predictive.
 */
export function classifyFxMarketRegime(input = {}) {
  if (!plain(input)) fail("INVALID_FX_REGIME_INPUT", "Input must be a plain object.");
  const allowed = ["candles", "adxPeriod", "atrPeriod", "weakTrendThreshold", "strongTrendThreshold", "expansionThreshold", "contractionThreshold", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_REGIME_FIELD", "Unexpected field: " + key + ".");
  const {
    candles, adxPeriod = 14, atrPeriod = 14,
    weakTrendThreshold = "20", strongTrendThreshold = "25",
    expansionThreshold = "1.25", contractionThreshold = "0.8",
    precision = 8
  } = input;
  if (!Number.isInteger(adxPeriod) || adxPeriod < 2 || adxPeriod > 500) fail("INVALID_FX_REGIME_PERIOD", "adxPeriod must be an integer from 2 to 500.");
  if (!Number.isInteger(atrPeriod) || atrPeriod < 1 || atrPeriod > 500) fail("INVALID_FX_REGIME_PERIOD", "atrPeriod must be an integer from 1 to 500.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  if (!Array.isArray(candles) || candles.length < Math.max(adxPeriod * 2, atrPeriod + 1) || candles.length > 5000) {
    fail("INVALID_FX_REGIME_CANDLES", "Provide enough candles for ADX and ATR baselines, up to 5000.");
  }
  for (let i = 0; i < candles.length; i += 1) {
    if (!Object.hasOwn(candles, i)) fail("INVALID_FX_REGIME_CANDLES", "Candle series cannot be sparse.");
    if (candles[i] === null || typeof candles[i] !== "object" || Array.isArray(candles[i])) fail("INVALID_FX_REGIME_CANDLE", "Each candle must be an OHLC object.");
  }
  const adx = calculateADX({ candles, period: adxPeriod, precision, weakTrendThreshold, strongTrendThreshold });
  const atr = calculateATR({ candles, period: atrPeriod, precision, expansionThreshold, contractionThreshold });
  const latest = adx.series[adx.series.length - 1];
  const trendStrength = latest.trendStrength;
  const direction = latest.direction;
  const marketRegime = trendStrength === "weak-trend" ? "ranging" :
    trendStrength === "strong-trend" && direction !== "neutral" ? "trending-" + direction :
    "transition";
  const volatilityRegime = atr.volatilityRegime;
  const combinedRegime = marketRegime + "-" + volatilityRegime;
  return Object.freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.36.0",
    method: "wilder-adx-dmi-with-relative-wilder-atr",
    observations: candles.length,
    latestIndex: candles.length - 1,
    timestamp: candles[candles.length - 1].timestamp ?? null,
    marketRegime,
    combinedRegime,
    trend: Object.freeze({
      direction,
      strength: trendStrength,
      adx: latest.adx,
      plusDI: latest.plusDI,
      minusDI: latest.minusDI,
      weakTrendThreshold: String(weakTrendThreshold),
      strongTrendThreshold: String(strongTrendThreshold)
    }),
    volatility: Object.freeze({
      state: volatilityRegime,
      atr: atr.value,
      atrPercent: atr.atrPercent,
      baselineAtr: atr.baselineAtr,
      expansionRatio: atr.expansionRatio,
      expansionThreshold: atr.expansionThreshold,
      contractionThreshold: atr.contractionThreshold
    }),
    interpretation: "ADX classifies trend strength but not direction; +DI/-DI provide directional context. ATR classifies volatility relative to the prior ATR baseline. A ranging label does not imply low volatility, and volatility expansion does not imply direction.",
    limitations: "This is a latest-window OHLC classification, not a forecast or trade signal. Thresholds are explicit heuristics and are not universally calibrated across instruments or timeframes. Use only completed candles; intrabar values can change before close. Regime transitions and historical regime-conditioned performance require a separate time-series evaluation with point-in-time labels.",
    trace: Object.freeze([
      "validate-input-periods-and-candle-boundaries",
      "calculate-wilder-adx-and-directional-indicators",
      "classify-trend-strength-and-direction",
      "calculate-wilder-atr-and-prior-baseline",
      "classify-relative-volatility-independently",
      "combine-independent-regime-dimensions"
    ])
  });
}
