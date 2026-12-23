import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const frozen = value => Object.freeze(value);
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const decimal = (value, field) => {
  try { return Decimal.from(value); }
  catch (error) { fail("INVALID_PERFORMANCE_VALUE", field + " must be a valid decimal string or safe integer."); }
};
const numeric = (value, field) => {
  const parsed = Number(decimal(value, field).toString());
  if (!Number.isFinite(parsed)) fail("INVALID_PERFORMANCE_VALUE", field + " must be finite.");
  return parsed;
};
const round = (value, precision) => Number(value.toFixed(precision));
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const sampleDeviation = values => {
  if (values.length < 2) return null;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
};
const maxDrawdown = returns => {
  let equity = 1;
  let peak = 1;
  let worst = 0;
  for (const value of returns) {
    equity *= 1 + value / 100;
    if (!Number.isFinite(equity) || equity <= 0) fail("PERFORMANCE_NUMERIC_OVERFLOW", "Compounded equity became non-positive or non-finite.");
    if (equity > peak) peak = equity;
    worst = Math.max(worst, (peak - equity) / peak);
  }
  return worst;
};

/**
 * Analyze a sequence of closed-trade net R-multiples and periodic net returns.
 * Sharpe/Sortino use sample volatility; CAGR and drawdown use compounded period returns.
 * Returns are percentages per period; periodsPerYear annualizes them.
 */
export function analyzeTradingPerformance(input = {}) {
  if (!plain(input)) fail("INVALID_PERFORMANCE_INPUT", "Input must be a plain object.");
  const allowed = ["tradeResultsR", "periodReturnsPercent", "riskFreeRatePercentPerPeriod", "minimumAcceptableReturnPercentPerPeriod", "periodsPerYear", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_PERFORMANCE_FIELD", "Unexpected field: " + key + ".");
  const trades = input.tradeResultsR;
  const periods = input.periodReturnsPercent;
  if (!Array.isArray(trades) || trades.length < 1 || trades.length > 10000) {
    fail("INVALID_TRADE_SERIES", "tradeResultsR must be a dense array containing 1 to 10000 closed-trade net R results.");
  }
  if (!Array.isArray(periods) || periods.length < 2 || periods.length > 10000) {
    fail("INVALID_PERIOD_SERIES", "periodReturnsPercent must be a dense array containing 2 to 10000 periodic returns.");
  }
  for (let index = 0; index < trades.length; index += 1) if (!(index in trades)) fail("INVALID_TRADE_SERIES", "tradeResultsR cannot contain sparse entries.");
  for (let index = 0; index < periods.length; index += 1) if (!(index in periods)) fail("INVALID_PERIOD_SERIES", "periodReturnsPercent cannot contain sparse entries.");
  const precision = input.precision ?? 4;
  const periodsPerYear = input.periodsPerYear ?? 252;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  if (!Number.isInteger(periodsPerYear) || periodsPerYear < 1 || periodsPerYear > 366) fail("INVALID_PERIODS_PER_YEAR", "periodsPerYear must be an integer from 1 to 366.");
  const riskFree = numeric(input.riskFreeRatePercentPerPeriod ?? "0", "riskFreeRatePercentPerPeriod");
  const minimumAcceptable = numeric(input.minimumAcceptableReturnPercentPerPeriod ?? "0", "minimumAcceptableReturnPercentPerPeriod");
  const tradeValues = trades.map((value, index) => numeric(value, "tradeResultsR[" + index + "]"));
  const returns = periods.map((value, index) => numeric(value, "periodReturnsPercent[" + index + "]"));
  if (returns.some(value => value <= -100)) fail("INVALID_PERIOD_RETURN", "Each periodic return must be greater than -100 percent.");
  const wins = tradeValues.filter(value => value > 0);
  const losses = tradeValues.filter(value => value < 0);
  const grossProfit = wins.reduce((sum, value) => sum + value, 0);
  const grossLoss = -losses.reduce((sum, value) => sum + value, 0);
  const netProfit = tradeValues.reduce((sum, value) => sum + value, 0);
  const averageWin = wins.length ? grossProfit / wins.length : null;
  const averageLoss = losses.length ? grossLoss / losses.length : null;
  const payoffRatio = averageWin !== null && averageLoss > 0 ? averageWin / averageLoss : null;
  const expectancy = netProfit / tradeValues.length;
  let currentLosingStreak = 0;
  let longestLosingStreak = 0;
  for (const value of tradeValues) {
    currentLosingStreak = value < 0 ? currentLosingStreak + 1 : 0;
    longestLosingStreak = Math.max(longestLosingStreak, currentLosingStreak);
  }
  const averagePeriodReturn = mean(returns);
  const deviation = sampleDeviation(returns);
  const excessReturns = returns.map(value => value - riskFree);
  const downside = returns.map(value => Math.min(0, value - minimumAcceptable));
  const downsideDeviation = Math.sqrt(downside.reduce((sum, value) => sum + value * value, 0) / downside.length);
  const annualization = Math.sqrt(periodsPerYear);
  const sharpe = deviation === null || deviation === 0 ? null : mean(excessReturns) / deviation * annualization;
  const sortino = downsideDeviation === 0 ? null : mean(returns.map(value => value - minimumAcceptable)) / downsideDeviation * annualization;
  let growth = 1;
  for (const value of returns) growth *= 1 + value / 100;
  if (!Number.isFinite(growth) || growth <= 0) fail("PERFORMANCE_NUMERIC_OVERFLOW", "Compounded return is outside the supported numeric range.");
  const annualizedReturnPercent = (growth ** (periodsPerYear / returns.length) - 1) * 100;
  const drawdown = maxDrawdown(returns);
  const calmar = drawdown === 0 ? null : (annualizedReturnPercent / 100) / drawdown;
  const recoveryFactor = drawdown === 0 ? null : (growth - 1) / drawdown;
  return frozen({
    ok: true,
    tradeCount: tradeValues.length,
    periodCount: returns.length,
    wins: wins.length,
    losses: losses.length,
    breakevenTrades: tradeValues.length - wins.length - losses.length,
    winRatePercent: round(wins.length / tradeValues.length * 100, precision),
    grossProfitR: round(grossProfit, precision),
    grossLossR: round(grossLoss, precision),
    netProfitR: round(netProfit, precision),
    profitFactor: grossLoss === 0 ? null : round(grossProfit / grossLoss, precision),
    averageWinR: averageWin === null ? null : round(averageWin, precision),
    averageLossR: averageLoss === null ? null : round(averageLoss, precision),
    payoffRatio: payoffRatio === null ? null : round(payoffRatio, precision),
    expectancyRPerTrade: round(expectancy, precision),
    longestLosingStreak,
    periodicMeanReturnPercent: round(averagePeriodReturn, precision),
    annualizedReturnPercent: round(annualizedReturnPercent, precision),
    annualizedVolatilityPercent: deviation === null ? null : round(deviation * annualization, precision),
    maxDrawdownPercent: round(drawdown * 100, precision),
    sharpeRatio: sharpe === null ? null : round(sharpe, precision),
    sortinoRatio: sortino === null ? null : round(sortino, precision),
    calmarRatio: calmar === null ? null : round(calmar, precision),
    recoveryFactor: recoveryFactor === null ? null : round(recoveryFactor, precision),
    methodology: frozen({
      tradeResults: "Closed-trade net R-multiples; positive=win, negative=loss, zero=breakeven.",
      periodicReturns: "Net percentage returns per equal-length period; caller supplies aligned sampling and periodsPerYear.",
      sharpe: "Arithmetic mean excess periodic return divided by sample standard deviation, annualized by sqrt(periodsPerYear).",
      sortino: "Mean return above minimum acceptable return divided by downside root-mean-square deviation, annualized by sqrt(periodsPerYear).",
      calmar: "Annualized geometric return divided by maximum compounded peak-to-trough drawdown.",
      quantification: "Descriptive historical performance metrics, not a forecast, guarantee or investment recommendation."
    }),
    trace: frozen(["validate-dense-trade-and-period-series", "aggregate-net-trade-outcomes", "measure-win-loss-payoff-and-expectancy", "compound-period-returns-and-drawdown", "annualize-sharpe-sortino-and-calmar"])
  });
}
