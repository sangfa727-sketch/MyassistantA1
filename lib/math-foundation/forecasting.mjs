import { Decimal, MathFoundationError } from "./decimal.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const SCENARIOS = Object.freeze(["best", "base", "worst"]);
function object(value, name, allowed) {
  assertPlainDataObject(value, { invalidCode: "INVALID_FORECAST_INPUT", unexpectedCode: "UNEXPECTED_FORECAST_INPUT", allowedFields: allowed, label: name });
  return value;
}
function nonNegative(value, name) {
  const amount = Decimal.from(value);
  if (amount.compare("0") < 0) fail("INVALID_FORECAST_INPUT", name + " cannot be negative.");
  return amount;
}
function growth(value, name) {
  const rate = Decimal.from(value);
  if (rate.compare("-100") < 0 || rate.compare("1000") > 0) fail("INVALID_GROWTH_RATE", name + " must be between -100 and 1000 percent.");
  return rate;
}
function factor(rate, precision) {
  const exactRatePrecision = Math.max(precision, Math.min(30, rate.scale + 2));
  return Decimal.from("1").add(rate.divide("100", exactRatePrecision).value);
}
function project(start, multiplier, periods) {
  const values = [];
  let value = start;
  for (let period = 1; period <= periods; period += 1) {
    value = value.multiply(multiplier);
    values.push(value);
  }
  return values;
}
function validatePrecision(precision) {
  if (!Number.isInteger(precision) || precision < 0 || precision > 30) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 30.");
}
function validatePeriods(periods) {
  if (!Number.isInteger(periods) || periods < 1 || periods > 120) fail("INVALID_FORECAST_PERIODS", "Periods must be an integer from 1 to 120.");
}

/** Deterministic best/base/worst projections. Growth adjustments are percentage-point deltas. */
export function forecastFinancialScenarios(input = {}) {\n  object(input, "forecast input", ["assumptions", "periods", "scenarios", "precision"]);\n  const { assumptions, periods, scenarios, precision = 12 } = input;
  validatePrecision(precision);
  validatePeriods(periods);
  object(assumptions, "assumptions", ["revenue", "expenses", "cashFlow"]);
  const revenueInput = object(assumptions.revenue, "revenue", ["startingValue", "growthRate"]);
  const expenseInput = object(assumptions.expenses, "expenses", ["startingValue", "growthRate"]);
  const cashInput = object(assumptions.cashFlow, "cashFlow", ["openingCash", "operatingCashFlow", "operatingCashFlowGrowthRate", "investingCashFlowPerPeriod", "financingCashFlowPerPeriod"]);
  const revenueStart = nonNegative(revenueInput.startingValue, "revenue.startingValue");
  const expenseStart = nonNegative(expenseInput.startingValue, "expenses.startingValue");
  const revenueGrowth = growth(revenueInput.growthRate, "revenue.growthRate");
  const expenseGrowth = growth(expenseInput.growthRate, "expenses.growthRate");
  const openingCash = nonNegative(cashInput.openingCash, "cashFlow.openingCash");
  const operatingCash = Decimal.from(cashInput.operatingCashFlow);
  const operatingGrowth = growth(cashInput.operatingCashFlowGrowthRate, "cashFlow.operatingCashFlowGrowthRate");
  const investingCash = Decimal.from(cashInput.investingCashFlowPerPeriod);
  const financingCash = Decimal.from(cashInput.financingCashFlowPerPeriod);
  object(scenarios, "scenarios", SCENARIOS);
  for (const name of SCENARIOS) if (!Object.hasOwn(scenarios, name)) fail("MISSING_SCENARIO", "All best, base and worst scenarios are required.");

  const results = {};
  const scenarioRates = {};
  for (const name of SCENARIOS) {
    const scenario = object(scenarios[name], name + " scenario", ["revenueGrowthAdjustment", "expenseGrowthAdjustment", "operatingCashFlowGrowthAdjustment"]);
    const revenueRate = growth(revenueGrowth.add(Decimal.from(scenario.revenueGrowthAdjustment)), name + ".revenueGrowthRate");
    const expenseRate = growth(expenseGrowth.add(Decimal.from(scenario.expenseGrowthAdjustment)), name + ".expenseGrowthRate");
    const cashRate = growth(operatingGrowth.add(Decimal.from(scenario.operatingCashFlowGrowthAdjustment)), name + ".operatingCashFlowGrowthRate");
    scenarioRates[name] = { revenue: revenueRate, expenses: expenseRate, cash: cashRate };
    const revenues = project(revenueStart, factor(revenueRate, precision), periods);
    const expenses = project(expenseStart, factor(expenseRate, precision), periods);
    const operatingFlows = project(operatingCash, factor(cashRate, precision), periods);
    let closingCash = openingCash;
    const rows = revenues.map((revenue, index) => {
      const expense = expenses[index];
      const operatingProfit = revenue.subtract(expense);
      const netCashFlow = operatingFlows[index].add(investingCash).add(financingCash);
      closingCash = closingCash.add(netCashFlow);
      return Object.freeze({ period: index + 1, revenue: revenue.toString(), expenses: expense.toString(), operatingProfit: operatingProfit.toString(), operatingCashFlow: operatingFlows[index].toString(), investingCashFlow: investingCash.toString(), financingCashFlow: financingCash.toString(), netCashFlow: netCashFlow.toString(), closingCash: closingCash.toString(), cashStatus: closingCash.compare("0") < 0 ? "cash-deficit" : "non-negative" });
    });
    results[name] = Object.freeze({ assumptions: Object.freeze({ revenueGrowthRate: revenueRate.toString(), expenseGrowthRate: expenseRate.toString(), operatingCashFlowGrowthRate: cashRate.toString() }), periods: Object.freeze(rows) });
  }
  if (scenarioRates.best.revenue.compare(scenarioRates.base.revenue) < 0 || scenarioRates.base.revenue.compare(scenarioRates.worst.revenue) < 0 || scenarioRates.best.expenses.compare(scenarioRates.base.expenses) > 0 || scenarioRates.base.expenses.compare(scenarioRates.worst.expenses) > 0) fail("MISORDERED_SCENARIOS", "Best, base and worst revenue/expense growth assumptions must be ordered consistently.");
  const ranges = Array.from({ length: periods }, (_, index) => {
    const rows = SCENARIOS.map(name => results[name].periods[index]);
    const range = key => {
      const values = rows.map(row => Decimal.from(row[key]));
      values.sort((a, b) => a.compare(b));
      return Object.freeze({ min: values[0].toString(), max: values[values.length - 1].toString() });
    };
    return Object.freeze({ period: index + 1, revenue: range("revenue"), operatingProfit: range("operatingProfit"), closingCash: range("closingCash") });
  });
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.6.0", precision, periods, scenarios: Object.freeze(results), scenarioRanges: Object.freeze(ranges), uncertaintyModel: "deterministic-scenario-envelope-not-probability-interval", trace: Object.freeze(["validate-forecast-inputs", "validate-scenario-assumptions", "compound-decimal-growth-rates", "project-revenue-expenses-and-cash-flows", "aggregate-scenario-uncertainty-ranges"]) });
}

/** Calculate unit and revenue break-even using an exact ceiling for whole units. */
export function calculateBreakEven(input = {}) {\n  object(input, "break-even input", ["fixedCosts", "sellingPricePerUnit", "variableCostPerUnit", "precision"]);\n  const { fixedCosts, sellingPricePerUnit, variableCostPerUnit, precision = 12 } = input;
  validatePrecision(precision);
  const fixed = nonNegative(fixedCosts, "fixedCosts");
  const price = nonNegative(sellingPricePerUnit, "sellingPricePerUnit");
  const variable = nonNegative(variableCostPerUnit, "variableCostPerUnit");
  const contribution = price.subtract(variable);
  if (contribution.compare("0") <= 0) fail("NON_POSITIVE_CONTRIBUTION", "Selling price must exceed variable cost per unit.");
  const divided = fixed.divide(contribution, precision);
  const scaledDenominator = contribution.coefficient;
  const scaledNumerator = fixed.coefficient * (10n ** BigInt(contribution.scale));
  const denominator = scaledDenominator * (10n ** BigInt(fixed.scale));
  const units = fixed.compare("0") === 0 ? 0n : (scaledNumerator + denominator - 1n) / denominator;
  const unitDecimal = Decimal.from(units);
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.6.0", fixedCosts: fixed.toString(), sellingPricePerUnit: price.toString(), variableCostPerUnit: variable.toString(), contributionMarginPerUnit: contribution.toString(), breakEvenUnits: units.toString(), breakEvenRevenue: unitDecimal.multiply(price).toString(), unitsAtPrecision: divided.value.toString(), exactDivision: divided.exact, precision, trace: Object.freeze(["validate-non-negative-cost-and-price", "calculate-unit-contribution-margin", "divide-fixed-costs-by-contribution", "round-required-units-up-to-whole-unit"]) });
}

/** Run bounded one-variable/multi-variable sensitivity cases against operating profit. */
export function analyzeForecastSensitivity(input = {}) {\n  object(input, "sensitivity input", ["revenue", "variableCosts", "fixedCosts", "cases", "precision"]);\n  const { revenue, variableCosts, fixedCosts, cases, precision = 12 } = input;
  validatePrecision(precision);
  const baseRevenue = nonNegative(revenue, "revenue");
  const baseVariable = nonNegative(variableCosts, "variableCosts");
  const baseFixed = nonNegative(fixedCosts, "fixedCosts");
  assertDenseDataArray(cases, { invalidCode: "INVALID_SENSITIVITY_CASES", label: "Sensitivity cases", maxLength: 50 });
  if (cases.length < 1) fail("INVALID_SENSITIVITY_CASES", "Provide 1 to 50 sensitivity cases.");
  const ids = new Set();
  const rows = cases.map(item => {
    object(item, "sensitivity case", ["id", "revenueChangePercent", "variableCostChangePercent", "fixedCostChangePercent"]);
    if (typeof item.id !== "string" || !/^[A-Za-z0-9._-]{1,40}$/.test(item.id) || ids.has(item.id)) fail("INVALID_SENSITIVITY_ID", "Sensitivity case IDs must be unique valid identifiers.");
    ids.add(item.id);
    const change = (amount, value, field) => {
      const rate = Decimal.from(value);
      if (rate.compare("-100") < 0 || rate.compare("1000") > 0) fail("INVALID_SENSITIVITY_CHANGE", field + " must be between -100 and 1000 percent.");
      return amount.multiply(factor(rate, precision));
    };
    const adjustedRevenue = change(baseRevenue, item.revenueChangePercent, "revenueChangePercent");
    const adjustedVariable = change(baseVariable, item.variableCostChangePercent, "variableCostChangePercent");
    const adjustedFixed = change(baseFixed, item.fixedCostChangePercent, "fixedCostChangePercent");
    const profit = adjustedRevenue.subtract(adjustedVariable).subtract(adjustedFixed);
    const margin = adjustedRevenue.compare("0") === 0 ? null : profit.divide(adjustedRevenue, precision).value.multiply("100").toString();
    return Object.freeze({ id: item.id, revenue: adjustedRevenue.toString(), variableCosts: adjustedVariable.toString(), fixedCosts: adjustedFixed.toString(), operatingProfit: profit.toString(), operatingMarginPercent: margin, status: profit.compare("0") < 0 ? "loss" : "non-negative" });
  });
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.6.0", precision, base: Object.freeze({ revenue: baseRevenue.toString(), variableCosts: baseVariable.toString(), fixedCosts: baseFixed.toString(), operatingProfit: baseRevenue.subtract(baseVariable).subtract(baseFixed).toString() }), cases: Object.freeze(rows), trace: Object.freeze(["validate-base-values-and-cases", "apply-decimal-percentage-shocks", "recalculate-operating-profit-and-margin", "classify-profit-or-loss"]) });
}
