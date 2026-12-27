import { Decimal, MathFoundationError } from "./decimal.mjs";
import { assertPlainDataObject } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const nonNegative = (value, field) => {
  const result = Decimal.from(value);
  if (result.compare("0") < 0) fail("INVALID_TRADING_RISK_INPUT", field + " cannot be negative.");
  return result;
};
const priceValue = value => Decimal.from(value);
const precisionCheck = precision => {
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 26 for guarded intermediate calculations.");
};

/** Size a position from account risk, stop distance and instrument value per price unit. */
export function calculatePositionSize(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_TRADING_RISK_INPUT",
    unexpectedCode: "UNEXPECTED_TRADING_RISK_FIELD",
    allowedFields: ["accountEquity", "riskPercent", "entryPrice", "stopLossPrice", "valuePerPriceUnit", "direction", "precision"],
    label: "Position-size input"
  });
  const { accountEquity, riskPercent, entryPrice, stopLossPrice, valuePerPriceUnit, direction, precision = 8 } = input;
  precisionCheck(precision);
  const equity = nonNegative(accountEquity, "accountEquity");
  const riskRate = nonNegative(riskPercent, "riskPercent");
  const entry = priceValue(entryPrice);
  const stop = priceValue(stopLossPrice);
  const unitValue = nonNegative(valuePerPriceUnit, "valuePerPriceUnit");
  if (equity.compare("0") <= 0 || riskRate.compare("0") <= 0 || riskRate.compare("100") > 0 || unitValue.compare("0") <= 0) fail("INVALID_TRADING_RISK_INPUT", "Equity and valuePerPriceUnit must be positive; riskPercent must be greater than 0 and no more than 100.");
  if (!["long", "short"].includes(direction)) fail("INVALID_TRADE_DIRECTION", "direction must be long or short.");
  if (direction === "long" && stop.compare(entry) >= 0 || direction === "short" && stop.compare(entry) <= 0) fail("INVALID_STOP_LOSS", "Stop loss must be below entry for long trades and above entry for short trades.");
  const distance = direction === "long" ? entry.subtract(stop) : stop.subtract(entry);
  const riskAmount = equity.multiply(riskRate).divide("100", precision + 4).value;
  const riskPerUnit = distance.multiply(unitValue);
  const quantity = riskAmount.divide(riskPerUnit, precision);
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.7.0", direction, accountEquity: equity.toString(), riskPercent: riskRate.toString(), riskAmount: riskAmount.toString(), entryPrice: entry.toString(), stopLossPrice: stop.toString(), stopDistance: distance.toString(), valuePerPriceUnit: unitValue.toString(), riskPerUnit: riskPerUnit.toString(), positionQuantity: quantity.value.toString(), estimatedRisk: quantity.value.multiply(riskPerUnit).toString(), precision, trace: Object.freeze(["validate-equity-risk-and-direction", "calculate-stop-distance", "calculate-account-risk-budget", "calculate-risk-per-unit", "divide-risk-budget-by-risk-per-unit"]) });
}

/** Evaluate gross reward/risk and reward-to-risk ratio for a defined trade. */
export function calculateTradeRiskReward(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_TRADING_RISK_INPUT",
    unexpectedCode: "UNEXPECTED_TRADING_RISK_FIELD",
    allowedFields: ["entryPrice", "stopLossPrice", "takeProfitPrice", "direction", "valuePerPriceUnit", "precision"],
    label: "Trade risk/reward input"
  });
  const { entryPrice, stopLossPrice, takeProfitPrice, direction, valuePerPriceUnit = "1", precision = 8 } = input;
  precisionCheck(precision);
  const entry = priceValue(entryPrice);
  const stop = priceValue(stopLossPrice);
  const target = priceValue(takeProfitPrice);
  const unitValue = nonNegative(valuePerPriceUnit, "valuePerPriceUnit");
  if (unitValue.compare("0") <= 0) fail("INVALID_TRADING_RISK_INPUT", "valuePerPriceUnit must be positive.");
  if (!["long", "short"].includes(direction)) fail("INVALID_TRADE_DIRECTION", "direction must be long or short.");
  const valid = direction === "long" ? stop.compare(entry) < 0 && target.compare(entry) > 0 : stop.compare(entry) > 0 && target.compare(entry) < 0;
  if (!valid) fail("INVALID_TRADE_LEVELS", "Stop loss and take profit must be on the correct sides of entry.");
  const riskDistance = direction === "long" ? entry.subtract(stop) : stop.subtract(entry);
  const rewardDistance = direction === "long" ? target.subtract(entry) : entry.subtract(target);
  const riskPerUnit = riskDistance.multiply(unitValue);
  const rewardPerUnit = rewardDistance.multiply(unitValue);
  const ratio = rewardPerUnit.divide(riskPerUnit, precision);
  return Object.freeze({ ok: true, direction, riskDistance: riskDistance.toString(), rewardDistance: rewardDistance.toString(), riskPerUnit: riskPerUnit.toString(), rewardPerUnit: rewardPerUnit.toString(), rewardToRisk: ratio.value.toString(), exactRatio: ratio.exact, trace: Object.freeze(["validate-trade-direction-and-levels", "calculate-risk-and-reward-distances", "apply-unit-value", "divide-reward-by-risk"]) });
}

/** Calculate expectancy in R-multiples from win rate and average win/loss. */
export function calculateTradeExpectancy(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_TRADING_RISK_INPUT",
    unexpectedCode: "UNEXPECTED_TRADING_RISK_FIELD",
    allowedFields: ["winRatePercent", "averageWinR", "averageLossR", "costsR", "precision"],
    label: "Trade expectancy input"
  });
  const { winRatePercent, averageWinR, averageLossR, costsR = "0", precision = 8 } = input;
  precisionCheck(precision);
  const winRate = nonNegative(winRatePercent, "winRatePercent");
  const averageWin = nonNegative(averageWinR, "averageWinR");
  const averageLoss = nonNegative(averageLossR, "averageLossR");
  const costs = nonNegative(costsR, "costsR");
  if (winRate.compare("100") > 0 || averageWin.compare("0") <= 0 || averageLoss.compare("0") <= 0) fail("INVALID_EXPECTANCY_INPUT", "Win rate must be 0–100 and average win/loss must be positive.");
  const winProbability = winRate.divide("100", precision + 4).value;
  const lossProbability = Decimal.from("1").subtract(winProbability);
  const gross = winProbability.multiply(averageWin).subtract(lossProbability.multiply(averageLoss));
  const net = gross.subtract(costs);
  return Object.freeze({ ok: true, winRatePercent: winRate.toString(), averageWinR: averageWin.toString(), averageLossR: averageLoss.toString(), costsR: costs.toString(), grossExpectancyR: gross.toString(), netExpectancyR: net.toString(), profitableBeforeCosts: gross.compare("0") > 0, profitableAfterCosts: net.compare("0") > 0, precision, trace: Object.freeze(["validate-expectancy-inputs", "convert-win-rate-to-probability", "calculate-weighted-outcome", "subtract-trading-costs"]) });
}
