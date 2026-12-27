import test from "node:test";
import assert from "node:assert/strict";
import { calculateFinancialRatios } from "../lib/math-foundation/financial-ratios.mjs";
const find = (result, id) => result.ratios.find(item => item.id === id);

test("calculates liquidity, profitability, leverage, efficiency and cash-flow ratios", () => {
  const result = calculateFinancialRatios({
    incomeStatement: { revenue: "2000", netCreditSales: "1800", costOfGoodsSold: "1200", operatingIncome: "300", netIncome: "200", interestExpense: "50" },
    balanceSheet: { cash: "200", currentAssets: "800", inventory: "300", currentLiabilities: "400", totalAssets: "2000", totalLiabilities: "1000", totalEquity: "1000" },
    averages: { averageInventory: "400", averageReceivables: "250", averageTotalAssets: "1800", averageTotalEquity: "900" },
    cashFlow: { operatingCashFlow: "250", capitalExpenditures: "80" }
  });
  assert.equal(find(result, "liquidity.current").value, "2");
  assert.equal(find(result, "liquidity.quick").value, "1.25");
  assert.equal(find(result, "liquidity.cash").value, "0.5");
  assert.equal(find(result, "profitability.gross-margin").value, "40");
  assert.equal(find(result, "profitability.operating-margin").value, "15");
  assert.equal(find(result, "profitability.net-margin").value, "10");
  assert.equal(find(result, "profitability.return-on-assets").value, "11.1111111111");
  assert.equal(find(result, "profitability.return-on-equity").value, "22.2222222222");
  assert.equal(find(result, "leverage.debt-ratio").value, "50");
  assert.equal(find(result, "leverage.debt-to-equity").value, "1");
  assert.equal(find(result, "leverage.interest-coverage").value, "6");
  assert.equal(find(result, "efficiency.inventory-turnover").value, "3");
  assert.equal(find(result, "efficiency.receivables-turnover").value, "7.2");
  assert.equal(find(result, "efficiency.asset-turnover").value, "1.111111111111");
  assert.equal(find(result, "cashflow.operating-cash-flow").value, "0.625");
  assert.equal(result.cashFlow.value, "170");
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.ratios));
});

test("derives gross profit and reports missing inputs without fabricating ratios", () => {
  const result = calculateFinancialRatios({ incomeStatement: { revenue: "100", costOfGoodsSold: "60" } });
  assert.equal(find(result, "profitability.gross-margin").value, "40");
  assert.equal(find(result, "liquidity.current").status, "insufficient-data");
  assert.equal(find(result, "profitability.net-margin").status, "insufficient-data");
  assert.equal(result.cashFlow.status, "insufficient-data");
});

test("zero and negative denominators are reported as undefined rather than divided", () => {
  const result = calculateFinancialRatios({
    incomeStatement: { revenue: "100", netIncome: "10", operatingIncome: "20", interestExpense: "0" },
    balanceSheet: { currentAssets: "100", currentLiabilities: "0", totalAssets: "0", totalLiabilities: "10", totalEquity: "-5" }
  });
  assert.equal(find(result, "liquidity.current").status, "undefined");
  assert.equal(find(result, "leverage.debt-ratio").status, "undefined");
  assert.equal(find(result, "leverage.debt-to-equity").status, "undefined");
  assert.equal(find(result, "leverage.interest-coverage").status, "undefined");
});

test("supports negative profitability and cash flow values with exact decimal arithmetic", () => {
  const result = calculateFinancialRatios({
    incomeStatement: { revenue: "100", costOfGoodsSold: "120", netIncome: "-10" },
    balanceSheet: { totalAssets: "100", totalLiabilities: "40" },
    averages: { averageTotalAssets: "80" },
    cashFlow: { operatingCashFlow: "-0.004", capitalExpenditures: "0.001" }
  });
  assert.equal(find(result, "profitability.gross-margin").value, "-20");
  assert.equal(find(result, "profitability.return-on-assets").value, "-12.5");
  assert.equal(result.cashFlow.value, "-0.005");
});

test("validates sections, unknown fields and precision", () => {
  assert.throws(() => calculateFinancialRatios({ incomeStatement: [] }), { code: "INVALID_FINANCIAL_INPUT" });
  assert.throws(() => calculateFinancialRatios({ incomeStatement: { revenue: "10", mystery: "1" } }), { code: "UNEXPECTED_FINANCIAL_INPUT" });
  assert.throws(() => calculateFinancialRatios({ balanceSheet: { cash: "not-money" } }), { code: "INVALID_DECIMAL" });
  assert.throws(() => calculateFinancialRatios({ precision: 31 }), { code: "INVALID_PRECISION" });
});

test("rejects hostile top-level and nested accessors without executing them", () => {
  let executed = false;
  const topLevel = {};
  Object.defineProperty(topLevel, "incomeStatement", {
    enumerable: true,
    get() { executed = true; return { revenue: "100" }; }
  });
  assert.throws(() => calculateFinancialRatios(topLevel), { code: "INVALID_FINANCIAL_INPUT" });
  assert.equal(executed, false);

  const nested = {};
  Object.defineProperty(nested, "revenue", {
    enumerable: true,
    get() { executed = true; return "100"; }
  });
  assert.throws(() => calculateFinancialRatios({ incomeStatement: nested }), { code: "INVALID_FINANCIAL_INPUT" });
  assert.equal(executed, false);
});

test("rejects symbol and non-enumerable properties in financial ratio inputs", () => {
  const nested = { revenue: "100" };
  Object.defineProperty(nested, "hidden", { value: "1", enumerable: false });
  assert.throws(() => calculateFinancialRatios({ incomeStatement: nested }), { code: "INVALID_FINANCIAL_INPUT" });
  assert.throws(() => calculateFinancialRatios({ incomeStatement: { revenue: "100", [Symbol("x")]: "1" } }), { code: "INVALID_FINANCIAL_INPUT" });
  assert.throws(() => calculateFinancialRatios({ [Symbol("x")]: true }), { code: "INVALID_FINANCIAL_INPUT" });
});
