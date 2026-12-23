import { MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const number = (value, field) => {
  if (!(typeof value === "number" && Number.isFinite(value) || typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))) fail("INVALID_SIMULATION_NUMBER", field + " must be a finite decimal number.");
  const result = Number(value);
  if (!Number.isFinite(result)) fail("INVALID_SIMULATION_NUMBER", field + " must be finite.");
  return result;
};
const quantile = (values, probability) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(probability * sorted.length) - 1)];
};
const rounded = (value, precision) => Number(value.toFixed(precision));
const frozen = value => Object.freeze(value);

/** Seeded xorshift32 PRNG; output is an unsigned 32-bit integer divided by 2^32. */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/**
 * Monte Carlo strategy-risk estimate. Uses IEEE-754 Number arithmetic because
 * this is a statistical simulation, not an accounting or settlement calculation.
 * Quantiles use nearest-rank: sorted[ceil(p*n)-1].
 */
export function simulateTradingStrategyRisk(input = {}) {
  if (!plain(input)) fail("INVALID_STRATEGY_SIMULATION_INPUT", "Input must be a plain object.");
  const allowed = ["winRatePercent", "averageWinR", "averageLossR", "costsR", "riskPercent", "tradeCount", "simulations", "seed", "ruinDrawdownPercent", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_STRATEGY_SIMULATION_FIELD", "Unexpected field: " + key + ".");
  const winRate = number(input.winRatePercent, "winRatePercent");
  const averageWin = number(input.averageWinR, "averageWinR");
  const averageLoss = number(input.averageLossR, "averageLossR");
  const costs = number(input.costsR ?? 0, "costsR");
  const riskPercent = number(input.riskPercent, "riskPercent");
  const tradeCount = input.tradeCount;
  const simulations = input.simulations;
  const seed = input.seed;
  const ruinDrawdown = number(input.ruinDrawdownPercent ?? 50, "ruinDrawdownPercent");
  const precision = input.precision ?? 4;
  if (winRate < 0 || winRate > 100 || averageWin <= 0 || averageLoss <= 0 || costs < 0 || riskPercent <= 0 || riskPercent > 10) fail("INVALID_STRATEGY_SIMULATION_INPUT", "Win rate must be 0–100; win/loss R positive; costs non-negative; riskPercent greater than 0 and no more than 10.");
  if (!Number.isSafeInteger(tradeCount) || tradeCount < 1 || tradeCount > 5000) fail("INVALID_SIMULATION_TRADE_COUNT", "tradeCount must be an integer from 1 to 5000.");
  if (!Number.isSafeInteger(simulations) || simulations < 100 || simulations > 20000) fail("INVALID_SIMULATION_COUNT", "simulations must be an integer from 100 to 20000.");
  if (!Number.isSafeInteger(seed) || seed < 1 || seed > 4294967295) fail("INVALID_SIMULATION_SEED", "seed must be an integer from 1 to 4294967295.");
  if (tradeCount * simulations > 10000000) fail("SIMULATION_WORK_LIMIT", "tradeCount multiplied by simulations cannot exceed 10000000.");
  if (ruinDrawdown < 0 || ruinDrawdown >= 100) fail("INVALID_RUIN_DRAWDOWN", "ruinDrawdownPercent must be from 0 inclusive to less than 100.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");
  const riskFraction = riskPercent / 100;
  const winR = averageWin - costs;
  const lossR = averageLoss + costs;
  const winFactor = 1 + riskFraction * winR;
  const lossFactor = 1 - riskFraction * lossR;
  if (!(winFactor > 0) || !(lossFactor > 0) || !Number.isFinite(winFactor) || !Number.isFinite(lossFactor)) fail("NON_POSITIVE_EQUITY_FACTOR", "A single trade outcome would make equity non-positive.");
  const winProbability = winRate / 100;
  const netExpectancyR = winProbability * winR - (1 - winProbability) * lossR;
  const random = createRandom(seed);
  const ending = [];
  const drawdowns = [];
  const losingStreaks = [];
  let ruinedCount = 0;
  for (let run = 0; run < simulations; run += 1) {
    let equity = 1;
    let peak = 1;
    let maxDrawdown = 0;
    let currentLosingStreak = 0;
    let longestLosingStreak = 0;
    let ruined = false;
    for (let trade = 0; trade < tradeCount; trade += 1) {
      const won = random() < winProbability;
      if (won) {
        equity *= winFactor;
        currentLosingStreak = 0;
      } else {
        equity *= lossFactor;
        currentLosingStreak += 1;
        if (currentLosingStreak > longestLosingStreak) longestLosingStreak = currentLosingStreak;
      }
      if (!Number.isFinite(equity) || equity < 0) fail("SIMULATION_NUMERIC_OVERFLOW", "Simulation produced a non-finite equity value.");
      if (equity > peak) peak = equity;
      const drawdown = (peak - equity) / peak;
      if (drawdown > maxDrawdown) maxDrawdown = drawdown;
      if (!ruined && equity <= 1 - ruinDrawdown / 100) {
        ruined = true;
        break;
      }
    }
    if (ruined) ruinedCount += 1;
    ending.push(equity);
    drawdowns.push(maxDrawdown * 100);
    losingStreaks.push(longestLosingStreak);
  }
  const medianEnding = quantile(ending, 0.5);
  const medianDrawdown = quantile(drawdowns, 0.5);
  const medianStreak = quantile(losingStreaks, 0.5);
  const result = {
    ok: true,
    method: "seeded-xorshift32-independent-fixed-r-outcomes",
    seed,
    tradeCount,
    simulations,
    ruinDrawdownPercent: rounded(ruinDrawdown, precision),
    probabilityOfRuinPercent: rounded(ruinedCount / simulations * 100, precision),
    endingEquityMultiple: frozen({ p05: rounded(quantile(ending, 0.05), precision), median: rounded(medianEnding, precision), p95: rounded(quantile(ending, 0.95), precision) }),
    maxDrawdownPercent: frozen({ median: rounded(medianDrawdown, precision), p95: rounded(quantile(drawdowns, 0.95), precision) }),
    longestLosingStreak: frozen({ median: medianStreak, p95: quantile(losingStreaks, 0.95) }),
    netExpectancyR: rounded(netExpectancyR, precision),
    profitableAfterCosts: netExpectancyR > 0,
    precision,
    quantileMethod: "nearest-rank: sorted[ceil(p*n)-1]",
    interpretation: "Conditional scenario estimate only. Assumes stationary independent trade outcomes and fixed win/loss R with fixed fractional risk; it is not a forecast, guarantee or backtest. Excludes regime changes, variable slippage, gaps, correlation, execution failures, margin/liquidation and financing unless represented in costsR. Monte Carlo outputs vary by seed and simulation count.",
    trace: frozen(["validate-bounded-strategy-assumptions", "initialize-seeded-xorshift32-prng", "simulate-compounded-fixed-fraction-trade-paths", "measure-path-ruin-drawdown-and-losing-streak", "aggregate-nearest-rank-quantiles"])
  };
  return frozen(result);
}

