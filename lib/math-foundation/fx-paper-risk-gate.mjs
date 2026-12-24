import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const decimal = (value, field) => {
  try {
    if (typeof value === "number" && !Number.isSafeInteger(value)) fail("UNSAFE_FX_PAPER_RISK_NUMBER", field + " must be a decimal string unless it is a safe integer.");
    return Decimal.from(value);
  } catch (error) {
    if (error instanceof MathFoundationError) throw error;
    fail("INVALID_FX_PAPER_RISK_VALUE", field + " must be a valid decimal.");
  }
};
const positive = (value, field) => {
  const result = decimal(value, field);
  if (result.compare("0") <= 0) fail("INVALID_FX_PAPER_RISK_VALUE", field + " must be greater than zero.");
  return result;
};
const nonNegativeInteger = (value, field) => {
  if (!Number.isSafeInteger(value) || value < 0) fail("INVALID_FX_PAPER_RISK_COUNT", field + " must be a non-negative safe integer.");
  return value;
};
const percent = (numerator, denominator) => numerator.divide(denominator, 6).value.multiply("100");
const format = value => value.toString();
const ROOT_FIELDS = new Set(["equity", "peakEquity", "dayStartEquity", "dailyRealizedPnl", "consecutiveLosses", "tradesToday", "openPositions", "currentSpreadPips", "marketDataAgeSeconds", "limits", "warningAtPercent"]);
const LIMIT_FIELDS = new Set(["maxDailyLossPercent", "maxDrawdownPercent", "maxConsecutiveLosses", "maxTradesPerDay", "maxOpenPositions", "maxSpreadPips", "maxMarketDataAgeSeconds"]);

/**
 * Deterministic fail-closed pre-trade paper risk gate.
 * It evaluates supplied snapshots only and never submits, modifies, or closes orders.
 */
export function evaluateFxPaperRiskGate(input = {}) {
  if (!plain(input)) fail("INVALID_FX_PAPER_RISK_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) if (!ROOT_FIELDS.has(key)) fail("UNEXPECTED_FX_PAPER_RISK_FIELD", "Unexpected field: " + key + ".");
  const required = [...ROOT_FIELDS].filter(key => key !== "warningAtPercent");
  for (const key of required) if (!Object.hasOwn(input, key)) fail("MISSING_FX_PAPER_RISK_FIELD", "Missing required field: " + key + ".");
  if (!plain(input.limits)) fail("INVALID_FX_PAPER_RISK_LIMITS", "limits must be a plain object.");
  for (const key of Object.keys(input.limits)) if (!LIMIT_FIELDS.has(key)) fail("UNEXPECTED_FX_PAPER_RISK_LIMIT", "Unexpected risk limit: " + key + ".");
  for (const key of LIMIT_FIELDS) if (!Object.hasOwn(input.limits, key) || input.limits[key] === undefined) fail("MISSING_FX_PAPER_RISK_LIMIT", "Missing required risk limit: " + key + ".");

  const equity = positive(input.equity, "equity");
  const peakEquity = positive(input.peakEquity, "peakEquity");
  const dayStartEquity = positive(input.dayStartEquity, "dayStartEquity");
  if (peakEquity.compare(equity) < 0 || peakEquity.compare(dayStartEquity) < 0) fail("INVALID_FX_PAPER_RISK_EQUITY", "peakEquity must be at least current equity and dayStartEquity.");
  const dailyRealizedPnl = decimal(input.dailyRealizedPnl, "dailyRealizedPnl");
  const consecutiveLosses = nonNegativeInteger(input.consecutiveLosses, "consecutiveLosses");
  const tradesToday = nonNegativeInteger(input.tradesToday, "tradesToday");
  const openPositions = nonNegativeInteger(input.openPositions, "openPositions");
  const currentSpreadPips = decimal(input.currentSpreadPips, "currentSpreadPips");
  const marketDataAgeSeconds = decimal(input.marketDataAgeSeconds, "marketDataAgeSeconds");
  if (currentSpreadPips.compare("0") < 0 || marketDataAgeSeconds.compare("0") < 0) fail("INVALID_FX_PAPER_RISK_VALUE", "Spread and market data age cannot be negative.");

  const limits = {
    maxDailyLossPercent: positive(input.limits.maxDailyLossPercent, "maxDailyLossPercent"),
    maxDrawdownPercent: positive(input.limits.maxDrawdownPercent, "maxDrawdownPercent"),
    maxConsecutiveLosses: nonNegativeInteger(input.limits.maxConsecutiveLosses, "maxConsecutiveLosses"),
    maxTradesPerDay: nonNegativeInteger(input.limits.maxTradesPerDay, "maxTradesPerDay"),
    maxOpenPositions: nonNegativeInteger(input.limits.maxOpenPositions, "maxOpenPositions"),
    maxSpreadPips: positive(input.limits.maxSpreadPips, "maxSpreadPips"),
    maxMarketDataAgeSeconds: positive(input.limits.maxMarketDataAgeSeconds, "maxMarketDataAgeSeconds")
  };
  if (limits.maxConsecutiveLosses === 0 || limits.maxTradesPerDay === 0 || limits.maxOpenPositions === 0) fail("INVALID_FX_PAPER_RISK_LIMIT", "Count limits must be greater than zero.");
  const warningAtPercent = input.warningAtPercent === undefined ? Decimal.from("75") : decimal(input.warningAtPercent, "warningAtPercent");
  if (warningAtPercent.compare("0") <= 0 || warningAtPercent.compare("100") >= 0) fail("INVALID_FX_PAPER_RISK_WARNING", "warningAtPercent must be greater than zero and below 100.");

  const dailyLoss = dailyRealizedPnl.compare("0") < 0 ? dailyRealizedPnl.multiply("-1") : Decimal.from("0");
  const drawdown = peakEquity.subtract(equity);
  const dailyLossPercent = percent(dailyLoss, dayStartEquity);
  const drawdownPercent = percent(drawdown, peakEquity);
  const measures = [
    { key: "daily-loss", label: "Daily realized loss", current: dailyLossPercent, limit: limits.maxDailyLossPercent },
    { key: "equity-drawdown", label: "Peak-to-current equity drawdown", current: drawdownPercent, limit: limits.maxDrawdownPercent },
    { key: "consecutive-losses", label: "Consecutive losses", current: Decimal.from(String(consecutiveLosses)), limit: Decimal.from(String(limits.maxConsecutiveLosses)) },
    { key: "trades-per-day", label: "Trades today", current: Decimal.from(String(tradesToday)), limit: Decimal.from(String(limits.maxTradesPerDay)) },
    { key: "open-positions", label: "Open positions", current: Decimal.from(String(openPositions)), limit: Decimal.from(String(limits.maxOpenPositions)) },
    { key: "spread", label: "Current spread", current: currentSpreadPips, limit: limits.maxSpreadPips },
    { key: "market-data-age", label: "Market data age", current: marketDataAgeSeconds, limit: limits.maxMarketDataAgeSeconds }
  ];
  const checks = measures.map(item => {
    const utilization = item.current.divide(item.limit, 6).value.multiply("100");
    const state = item.current.compare(item.limit) >= 0 ? "blocked" :
      utilization.compare(warningAtPercent) >= 0 ? "warning" : "clear";
    return freeze({
      key: item.key, label: item.label, state,
      current: format(item.current), limit: format(item.limit),
      utilizationPercent: format(utilization)
    });
  });
  const blocked = checks.some(check => check.state === "blocked");
  const warning = checks.some(check => check.state === "warning");
  const status = blocked ? "blocked" : warning ? "warning" : "clear";
  return freeze({
    ok: true, version: "1.39.0", method: "deterministic-fail-closed-paper-pretrade-risk-gate",
    status, allowNewTrades: status === "clear", requiresOperatorReview: status !== "clear",
    snapshot: freeze({
      equity: equity.toString(), peakEquity: peakEquity.toString(), dayStartEquity: dayStartEquity.toString(),
      dailyRealizedPnl: dailyRealizedPnl.toString(),
      dailyRealizedLossPercent: dailyLossPercent.toString(),
      peakToCurrentDrawdownPercent: drawdownPercent.toString(),
      consecutiveLosses, tradesToday, openPositions,
      currentSpreadPips: currentSpreadPips.toString(), marketDataAgeSeconds: marketDataAgeSeconds.toString()
    }),
    checks: freeze(checks),
    methodology: freeze({
      warningAtPercent: warningAtPercent.toString(),
      thresholds: "A check warns at configured utilization and blocks at or above its hard limit; equality is blocked.",
      policy: "Any warning or blocked check disables new trades; blocked status takes precedence.",
      scope: "This is a snapshot-based gate. It does not reserve risk capacity or serialize concurrent trade admissions."
    }),
    limitations: "Paper-trading risk gate only. Snapshot freshness, account identity, broker truth, concurrent admission control, order execution, and emergency liquidation must be enforced by a trusted runtime and broker adapter."
  });
}
