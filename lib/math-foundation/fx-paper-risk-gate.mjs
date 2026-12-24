import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const positive = (value, field) => {
  let parsed;
  try { parsed = Decimal.from(value); } catch { fail("INVALID_FX_PAPER_RISK_VALUE", field + " must be a valid decimal string or safe integer."); }
  if (parsed.compare("0") <= 0) fail("INVALID_FX_PAPER_RISK_VALUE", field + " must be greater than zero.");
  return parsed;
};
const nonNegative = (value, field) => {
  let parsed;
  try { parsed = Decimal.from(value); } catch { fail("INVALID_FX_PAPER_RISK_VALUE", field + " must be a valid decimal string or safe integer."); }
  if (parsed.compare("0") < 0) fail("INVALID_FX_PAPER_RISK_VALUE", field + " cannot be negative.");
  return parsed;
};
const count = (value, field, min = 0) => {
  if (!Number.isSafeInteger(value) || value < min || value > 1_000_000) fail("INVALID_FX_PAPER_RISK_COUNT", field + " must be a safe integer within the supported range.");
  return value;
};
const pct = (amount, base, precision) => amount.divide(base, precision).value.multiply("100");
const freeze = value => Object.freeze(value);

/**
 * Evaluate fail-closed paper-trading risk controls from an explicit account
 * snapshot. This function reports a gate only; it never places or closes trades.
 */
export function evaluateFxPaperRiskGate(input = {}) {
  if (!plain(input)) fail("INVALID_FX_PAPER_RISK_INPUT", "Input must be a plain object.");
  const allowed = [
    "equity", "peakEquity", "dayStartEquity", "dailyRealizedPnl", "consecutiveLosses",
    "tradesToday", "openPositions", "currentSpreadPips", "marketDataAgeSeconds",
    "limits", "warningAtPercent", "precision"
  ];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_PAPER_RISK_FIELD", "Unexpected field: " + key + ".");
  const {
    equity, peakEquity, dayStartEquity, dailyRealizedPnl, consecutiveLosses,
    tradesToday, openPositions, currentSpreadPips, marketDataAgeSeconds, limits,
    warningAtPercent = "80", precision = 8
  } = input;
  if (!plain(limits)) fail("INVALID_FX_PAPER_RISK_LIMITS", "limits must be a plain object.");
  const limitFields = [
    "maxDailyLossPercent", "maxDrawdownPercent", "maxConsecutiveLosses",
    "maxTradesPerDay", "maxOpenPositions", "maxSpreadPips", "maxMarketDataAgeSeconds"
  ];
  for (const key of Object.keys(limits)) if (!limitFields.includes(key)) fail("UNEXPECTED_FX_PAPER_RISK_LIMIT", "Unexpected risk limit: " + key + ".");
  for (const key of limitFields) if (!Object.hasOwn(limits, key)) fail("MISSING_FX_PAPER_RISK_LIMIT", "Missing required risk limit: " + key + ".");
  if (!Number.isInteger(precision) || precision < 2 || precision > 18) fail("INVALID_PRECISION", "precision must be an integer from 2 to 18.");

  const currentEquity = positive(equity, "equity");
  const peak = positive(peakEquity, "peakEquity");
  const dayStart = positive(dayStartEquity, "dayStartEquity");
  if (peak.compare(currentEquity) < 0) fail("INVALID_FX_PAPER_RISK_EQUITY", "peakEquity cannot be below current equity.");
  const dailyPnl = Decimal.from(dailyRealizedPnl);
  const dailyLoss = dailyPnl.compare("0") < 0 ? dailyPnl.multiply("-1") : Decimal.from("0");
  const dailyLossPercent = pct(dailyLoss, dayStart, precision);
  const drawdownPercent = pct(peak.subtract(currentEquity), peak, precision);
  const lossStreak = count(consecutiveLosses, "consecutiveLosses");
  const dailyTrades = count(tradesToday, "tradesToday");
  const positions = count(openPositions, "openPositions");
  const spread = nonNegative(currentSpreadPips, "currentSpreadPips");
  const dataAge = nonNegative(marketDataAgeSeconds, "marketDataAgeSeconds");

  const dailyLimit = positive(limits.maxDailyLossPercent, "maxDailyLossPercent");
  const drawdownLimit = positive(limits.maxDrawdownPercent, "maxDrawdownPercent");
  const lossStreakLimit = count(limits.maxConsecutiveLosses, "maxConsecutiveLosses", 1);
  const tradesLimit = count(limits.maxTradesPerDay, "maxTradesPerDay", 1);
  const positionsLimit = count(limits.maxOpenPositions, "maxOpenPositions", 1);
  const spreadLimit = positive(limits.maxSpreadPips, "maxSpreadPips");
  const dataAgeLimit = positive(limits.maxMarketDataAgeSeconds, "maxMarketDataAgeSeconds");
  const warningPercent = positive(warningAtPercent, "warningAtPercent");
  if (warningPercent.compare("50") < 0 || warningPercent.compare("99") >= 0) fail("INVALID_FX_PAPER_RISK_WARNING", "warningAtPercent must be at least 50 and below 99.");

  const checks = [
    { key: "daily-loss", actual: dailyLossPercent, limit: dailyLimit, unit: "percent", label: "Daily realized loss limit" },
    { key: "equity-drawdown", actual: drawdownPercent, limit: drawdownLimit, unit: "percent", label: "Peak-to-current equity drawdown limit" },
    { key: "consecutive-losses", actual: Decimal.from(lossStreak), limit: Decimal.from(lossStreakLimit), unit: "trades", label: "Consecutive loss limit" },
    { key: "trades-per-day", actual: Decimal.from(dailyTrades), limit: Decimal.from(tradesLimit), unit: "trades", label: "Daily trade count limit" },
    { key: "open-positions", actual: Decimal.from(positions), limit: Decimal.from(positionsLimit), unit: "positions", label: "Concurrent open position limit" },
    { key: "spread", actual: spread, limit: spreadLimit, unit: "pips", label: "Maximum spread limit" },
    { key: "market-data-age", actual: dataAge, limit: dataAgeLimit, unit: "seconds", label: "Market data freshness limit" }
  ];
  const results = checks.map(check => {
    const ratio = check.actual.divide(check.limit, precision).value.multiply("100");
    const state = check.actual.compare(check.limit) >= 0 ? "blocked" :
      ratio.compare(warningPercent) >= 0 ? "warning" : "clear";
    return freeze({
      key: check.key, label: check.label, state, unit: check.unit,
      actual: check.actual.toString(), limit: check.limit.toString(),
      utilizationPercent: ratio.toString()
    });
  });
  const blocked = results.some(check => check.state === "blocked");
  const warning = results.some(check => check.state === "warning");
  const status = blocked ? "blocked" : warning ? "warning" : "clear";
  return freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.39.0",
    method: "fail-closed-fx-paper-trading-risk-gate",
    status,
    allowNewTrades: status === "clear",
    requiresOperatorReview: status !== "clear",
    checks: freeze(results),
    snapshot: freeze({
      equity: currentEquity.toString(), peakEquity: peak.toString(),
      dayStartEquity: dayStart.toString(), dailyRealizedPnl: dailyPnl.toString(),
      dailyRealizedLossPercent: dailyLossPercent.toString(), peakToCurrentDrawdownPercent: drawdownPercent.toString(),
      consecutiveLosses: lossStreak, tradesToday: dailyTrades, openPositions: positions,
      currentSpreadPips: spread.toString(), marketDataAgeSeconds: dataAge.toString()
    }),
    policy: freeze({
      blockBoundary: "A limit is breached at equality (actual >= limit).",
      warningBoundary: "Warning begins when utilization reaches warningAtPercent; warning state also blocks new trades.",
      dailyLoss: "Uses caller-supplied daily realized PnL only; floating PnL is not inferred.",
      drawdown: "Uses caller-supplied peak and current equity; caller must update peak consistently.",
      dataFreshness: "Market-data age is caller supplied; this module does not verify feed authenticity or clock synchronization.",
      action: "This is a deterministic decision report only. It does not execute, cancel, or close orders."
    }),
    limitations: "The caller is responsible for authoritative account snapshots, UTC/session-day rollover, reconciliation of broker fills, open-risk and margin checks, data-feed integrity, and durable audit logging. A clear gate is not a guarantee of safety or profitability.",
    trace: freeze([
      "validate-explicit-account-snapshot-and-complete-limits",
      "calculate-realized-daily-loss-and-equity-drawdown",
      "evaluate-trade-frequency-position-spread-and-data-freshness",
      "apply-warning-and-fail-closed-block-boundaries",
      "freeze-risk-gate-report"
    ])
  });
}
