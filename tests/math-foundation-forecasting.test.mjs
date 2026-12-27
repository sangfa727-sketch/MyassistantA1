import test from "node:test";
import assert from "node:assert/strict";
import { forecastFinancialScenarios, calculateBreakEven, analyzeForecastSensitivity } from "../lib/math-foundation/forecasting.mjs";

const assumptions = {
  revenue: { startingValue: "1000", growthRate: "5" },
  expenses: { startingValue: "700", growthRate: "3" },
  cashFlow: { openingCash: "500", operatingCashFlow: "200", operatingCashFlowGrowthRate: "2", investingCashFlowPerPeriod: "-50", financingCashFlowPerPeriod: "0" }
};
const scenarios = {
  best: { revenueGrowthAdjustment: "3", expenseGrowthAdjustment: "-1", operatingCashFlowGrowthAdjustment: "2" },
  base: { revenueGrowthAdjustment: "0", expenseGrowthAdjustment: "0", operatingCashFlowGrowthAdjustment: "0" },
  worst: { revenueGrowthAdjustment: "-3", expenseGrowthAdjustment: "2", operatingCashFlowGrowthAdjustment: "-2" }
};

test("forecasts best/base/worst scenarios with deterministic Decimal growth and cash reconciliation", () => {
  const result = forecastFinancialScenarios({ assumptions, periods: 2, scenarios });
  assert.equal(result.scenarios.base.periods[0].revenue, "1050");
  assert.equal(result.scenarios.base.periods[0].expenses, "721");
  assert.equal(result.scenarios.base.periods[0].operatingProfit, "329");
  assert.equal(result.scenarios.base.periods[0].operatingCashFlow, "204");
  assert.equal(result.scenarios.base.periods[0].closingCash, "654");
  assert.ok(Number(result.scenarios.best.periods[1].revenue) > Number(result.scenarios.base.periods[1].revenue));
  assert.ok(Number(result.scenarios.worst.periods[1].revenue) < Number(result.scenarios.base.periods[1].revenue));
  assert.equal(result.scenarioRanges[0].revenue.min, result.scenarios.worst.periods[0].revenue);
  assert.equal(result.scenarioRanges[0].revenue.max, result.scenarios.best.periods[0].revenue);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.scenarios.base.periods[0]));
});

test("forecast growth-rate conversion remains accurate even when output precision is zero", () => {
  const result = forecastFinancialScenarios({ assumptions, periods: 1, scenarios, precision: 0 });
  assert.equal(result.scenarios.base.periods[0].revenue, "1050");
});

test("forecast flags negative closing cash and permits negative operating cash flow", () => {
  const result = forecastFinancialScenarios({ assumptions: { ...assumptions, cashFlow: { ...assumptions.cashFlow, openingCash: "0", operatingCashFlow: "-100" } }, periods: 1, scenarios });
  assert.equal(result.scenarios.base.periods[0].cashStatus, "cash-deficit");
  assert.equal(result.scenarios.base.periods[0].closingCash, "-152");
});

test("forecast rejects missing scenarios, unknown fields, invalid ranges, misordered cases and excessive periods", () => {
  assert.throws(() => forecastFinancialScenarios({ assumptions, periods: 1, scenarios: { base: scenarios.base } }), { code: "MISSING_SCENARIO" });
  assert.throws(() => forecastFinancialScenarios({ assumptions: { ...assumptions, revenue: { ...assumptions.revenue, extra: "1" } }, periods: 1, scenarios }), { code: "UNEXPECTED_FORECAST_INPUT" });
  assert.throws(() => forecastFinancialScenarios({ assumptions: { ...assumptions, revenue: { startingValue: "1", growthRate: "-101" } }, periods: 1, scenarios }), { code: "INVALID_GROWTH_RATE" });
  assert.throws(() => forecastFinancialScenarios({ assumptions, periods: 121, scenarios }), { code: "INVALID_FORECAST_PERIODS" });
  assert.throws(() => forecastFinancialScenarios({ assumptions, periods: 1, scenarios: { ...scenarios, best: scenarios.worst } }), { code: "MISORDERED_SCENARIOS" });
  assert.throws(() => forecastFinancialScenarios({ assumptions, periods: 1, scenarios: { ...scenarios, base: { ...scenarios.base, unexpected: "1" } } }), { code: "UNEXPECTED_FORECAST_INPUT" });
});

test("break-even uses ceiling whole units and exact money arithmetic", () => {
  const result = calculateBreakEven({ fixedCosts: "1000", sellingPricePerUnit: "30", variableCostPerUnit: "20" });
  assert.equal(result.contributionMarginPerUnit, "10");
  assert.equal(result.unitsAtPrecision, "100");
  assert.equal(result.breakEvenUnits, "100");
  assert.equal(result.breakEvenRevenue, "3000");
  const fractional = calculateBreakEven({ fixedCosts: "100", sellingPricePerUnit: "30", variableCostPerUnit: "20" });
  assert.equal(fractional.unitsAtPrecision, "10");
  assert.equal(fractional.breakEvenUnits, "10");
  const fractionalUnit = calculateBreakEven({ fixedCosts: "101", sellingPricePerUnit: "30", variableCostPerUnit: "20" });
  assert.equal(fractionalUnit.unitsAtPrecision, "10.1");
  assert.equal(fractionalUnit.breakEvenUnits, "11");
  assert.equal(fractionalUnit.breakEvenRevenue, "330");
  assert.equal(calculateBreakEven({ fixedCosts: "0", sellingPricePerUnit: "30", variableCostPerUnit: "20" }).breakEvenUnits, "0");
});

test("break-even rejects negative costs and non-positive contribution margins", () => {
  assert.throws(() => calculateBreakEven({ fixedCosts: "-1", sellingPricePerUnit: "10", variableCostPerUnit: "2" }), { code: "INVALID_FORECAST_INPUT" });
  assert.throws(() => calculateBreakEven({ fixedCosts: "10", sellingPricePerUnit: "10", variableCostPerUnit: "10" }), { code: "NON_POSITIVE_CONTRIBUTION" });
});

test("sensitivity cases apply percentage shocks and report profit/loss and margin", () => {
  const result = analyzeForecastSensitivity({ revenue: "1000", variableCosts: "600", fixedCosts: "300", cases: [
    { id: "base", revenueChangePercent: "0", variableCostChangePercent: "0", fixedCostChangePercent: "0" },
    { id: "downside", revenueChangePercent: "-20", variableCostChangePercent: "5", fixedCostChangePercent: "0" },
    { id: "upside", revenueChangePercent: "10", variableCostChangePercent: "0", fixedCostChangePercent: "-10" }
  ] });
  assert.equal(result.base.operatingProfit, "100");
  assert.equal(result.cases[0].operatingMarginPercent, "10");
  assert.equal(result.cases[1].operatingProfit, "-130");
  assert.equal(result.cases[1].status, "loss");
  assert.equal(result.cases[2].operatingProfit, "230");
});

test("sensitivity rejects sparse, duplicate, malformed and unbounded cases", () => {
  const valid = { id: "case", revenueChangePercent: "0", variableCostChangePercent: "0", fixedCostChangePercent: "0" };
  assert.throws(() => analyzeForecastSensitivity({ revenue: "10", variableCosts: "2", fixedCosts: "1", cases: [valid, valid] }), { code: "INVALID_SENSITIVITY_ID" });
  assert.throws(() => analyzeForecastSensitivity({ revenue: "10", variableCosts: "2", fixedCosts: "1", cases: [new Array(1)] }), { code: "INVALID_FORECAST_INPUT" });
  assert.throws(() => analyzeForecastSensitivity({ revenue: "10", variableCosts: "2", fixedCosts: "1", cases: [{ ...valid, revenueChangePercent: "1001" }] }), { code: "INVALID_SENSITIVITY_CHANGE" });
  assert.throws(() => analyzeForecastSensitivity({ revenue: "10", variableCosts: "2", fixedCosts: "1", cases: new Array(1) }), { code: "INVALID_SENSITIVITY_CASES" });
});


test("forecasting rejects hostile top-level getters before reading input fields", () => {
  let executed = false;
  const hostile = Object.defineProperty({}, "assumptions", { enumerable: true, get() { executed = true; return assumptions; } });
  assert.throws(() => forecastFinancialScenarios(hostile), { code: "INVALID_FORECAST_INPUT" });
  assert.throws(() => calculateBreakEven(Object.defineProperty({}, "fixedCosts", { enumerable: true, get() { executed = true; return "1"; } })), { code: "INVALID_FORECAST_INPUT" });
  assert.throws(() => analyzeForecastSensitivity(Object.defineProperty({}, "revenue", { enumerable: true, get() { executed = true; return "1"; } })), { code: "INVALID_FORECAST_INPUT" });
  assert.equal(executed, false);
});

test("forecasting rejects symbol, hidden, accessor and unknown input properties", () => {
  const symbolInput = { fixedCosts: "1", sellingPricePerUnit: "2", variableCostPerUnit: "1" };
  symbolInput[Symbol("hidden")] = "x";
  assert.throws(() => calculateBreakEven(symbolInput), { code: "INVALID_FORECAST_INPUT" });
  const hiddenInput = { fixedCosts: "1", sellingPricePerUnit: "2", variableCostPerUnit: "1" };
  Object.defineProperty(hiddenInput, "secret", { value: "x" });
  assert.throws(() => calculateBreakEven(hiddenInput), { code: "INVALID_FORECAST_INPUT" });
  assert.throws(() => calculateBreakEven({ fixedCosts: "1", sellingPricePerUnit: "2", variableCostPerUnit: "1", extra: true }), { code: "UNEXPECTED_FORECAST_INPUT" });
  let executed = false;
  const nested = Object.defineProperty({ startingValue: "1" }, "growthRate", { enumerable: true, get() { executed = true; return "0"; } });
  assert.throws(() => forecastFinancialScenarios({ assumptions: { revenue: nested, expenses: assumptions.expenses, cashFlow: assumptions.cashFlow }, periods: 1, scenarios }), { code: "INVALID_FORECAST_INPUT" });
  assert.equal(executed, false);
});

test("sensitivity case arrays reject custom properties, symbols and accessors without executing them", () => {
  const valid = { id: "safe", revenueChangePercent: "0", variableCostChangePercent: "0", fixedCostChangePercent: "0" };
  const custom = [valid];
  custom.extra = true;
  assert.throws(() => analyzeForecastSensitivity({ revenue: "10", variableCosts: "2", fixedCosts: "1", cases: custom }), { code: "INVALID_SENSITIVITY_CASES" });
  const symbolic = [valid];
  symbolic[Symbol("extra")] = true;
  assert.throws(() => analyzeForecastSensitivity({ revenue: "10", variableCosts: "2", fixedCosts: "1", cases: symbolic }), { code: "INVALID_SENSITIVITY_CASES" });
  let executed = false;
  const accessor = [];
  Object.defineProperty(accessor, "0", { enumerable: true, get() { executed = true; return valid; } });
  accessor.length = 1;
  assert.throws(() => analyzeForecastSensitivity({ revenue: "10", variableCosts: "2", fixedCosts: "1", cases: accessor }), { code: "INVALID_SENSITIVITY_CASES" });
  assert.equal(executed, false);
});
