import { Decimal, MathFoundationError } from "./decimal.mjs";
import { assertPlainDataObject } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const FIELDS = Object.freeze({
  incomeStatement: ["revenue", "netCreditSales", "costOfGoodsSold", "grossProfit", "operatingIncome", "netIncome", "interestExpense"],
  balanceSheet: ["cash", "currentAssets", "inventory", "currentLiabilities", "totalAssets", "totalLiabilities", "totalEquity"],
  averages: ["averageInventory", "averageReceivables", "averageTotalAssets", "averageTotalEquity"],
  cashFlow: ["operatingCashFlow", "capitalExpenditures"]
});
function section(value, name) {
  if (value === undefined) return {};
  assertPlainDataObject(value, {
    invalidCode: "INVALID_FINANCIAL_INPUT",
    unexpectedCode: "UNEXPECTED_FINANCIAL_INPUT",
    allowedFields: FIELDS[name],
    label: name
  });
  return Object.fromEntries(Object.entries(value).map(([key, amount]) => [key, Decimal.from(amount)]));
}
function ratio({ id, label, formula, numerator, denominator, precision, percent = false }) {
  const inputs = Object.freeze({ numerator: numerator === null ? null : numerator.toString(), denominator: denominator === null ? null : denominator.toString() });
  const unit = percent ? "percent" : "times";
  if (numerator === null || denominator === null) return Object.freeze({ id, label, formula, value: null, unit, status: "insufficient-data", reason: "Required financial statement inputs were not supplied.", exact: null, inputs });
  if (denominator.compare("0") <= 0) return Object.freeze({ id, label, formula, value: null, unit, status: "undefined", reason: "The denominator must be greater than zero.", exact: null, inputs });
  const divided = numerator.divide(denominator, precision);
  return Object.freeze({ id, label, formula, value: (percent ? divided.value.multiply("100") : divided.value).toString(), unit, status: "calculated", reason: null, exact: divided.exact, inputs });
}

/** Calculate common liquidity, profitability, leverage, efficiency and cash-flow ratios. */
export function calculateFinancialRatios(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_FINANCIAL_INPUT",
    unexpectedCode: "UNEXPECTED_FINANCIAL_INPUT",
    allowedFields: ["incomeStatement", "balanceSheet", "averages", "cashFlow", "precision"],
    label: "financial ratio input"
  });
  const { incomeStatement, balanceSheet, averages, cashFlow, precision = 12 } = input;
  if (!Number.isInteger(precision) || precision < 0 || precision > 30) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 30.");
  const income = section(incomeStatement, "incomeStatement");
  const balance = section(balanceSheet, "balanceSheet");
  const average = section(averages, "averages");
  const flow = section(cashFlow, "cashFlow");
  const revenue = income.revenue ?? null;
  const cogs = income.costOfGoodsSold ?? null;
  const grossProfit = income.grossProfit ?? (revenue !== null && cogs !== null ? revenue.subtract(cogs) : null);
  const currentAssets = balance.currentAssets ?? null;
  const currentLiabilities = balance.currentLiabilities ?? null;
  const totalAssets = balance.totalAssets ?? null;
  const totalLiabilities = balance.totalLiabilities ?? null;
  const totalEquity = balance.totalEquity ?? null;
  const cfo = flow.operatingCashFlow ?? null;
  const capex = flow.capitalExpenditures ?? null;
  const ratios = [
    ratio({ id: "liquidity.current", label: "Current ratio", formula: "currentAssets / currentLiabilities", numerator: currentAssets, denominator: currentLiabilities, precision }),
    ratio({ id: "liquidity.quick", label: "Quick ratio", formula: "(currentAssets - inventory) / currentLiabilities", numerator: currentAssets !== null && balance.inventory !== undefined ? currentAssets.subtract(balance.inventory) : null, denominator: currentLiabilities, precision }),
    ratio({ id: "liquidity.cash", label: "Cash ratio", formula: "cash / currentLiabilities", numerator: balance.cash ?? null, denominator: currentLiabilities, precision }),
    ratio({ id: "profitability.gross-margin", label: "Gross margin", formula: "grossProfit / revenue * 100", numerator: grossProfit, denominator: revenue, precision, percent: true }),
    ratio({ id: "profitability.operating-margin", label: "Operating margin", formula: "operatingIncome / revenue * 100", numerator: income.operatingIncome ?? null, denominator: revenue, precision, percent: true }),
    ratio({ id: "profitability.net-margin", label: "Net margin", formula: "netIncome / revenue * 100", numerator: income.netIncome ?? null, denominator: revenue, precision, percent: true }),
    ratio({ id: "profitability.return-on-assets", label: "Return on assets", formula: "netIncome / averageTotalAssets * 100", numerator: income.netIncome ?? null, denominator: average.averageTotalAssets ?? null, precision, percent: true }),
    ratio({ id: "profitability.return-on-equity", label: "Return on equity", formula: "netIncome / averageTotalEquity * 100", numerator: income.netIncome ?? null, denominator: average.averageTotalEquity ?? null, precision, percent: true }),
    ratio({ id: "leverage.debt-ratio", label: "Debt ratio", formula: "totalLiabilities / totalAssets * 100", numerator: totalLiabilities, denominator: totalAssets, precision, percent: true }),
    ratio({ id: "leverage.debt-to-equity", label: "Debt-to-equity", formula: "totalLiabilities / totalEquity", numerator: totalLiabilities, denominator: totalEquity, precision }),
    ratio({ id: "leverage.interest-coverage", label: "Interest coverage", formula: "operatingIncome / interestExpense", numerator: income.operatingIncome ?? null, denominator: income.interestExpense ?? null, precision }),
    ratio({ id: "efficiency.inventory-turnover", label: "Inventory turnover", formula: "costOfGoodsSold / averageInventory", numerator: cogs, denominator: average.averageInventory ?? null, precision }),
    ratio({ id: "efficiency.receivables-turnover", label: "Receivables turnover", formula: "netCreditSales / averageReceivables", numerator: income.netCreditSales ?? null, denominator: average.averageReceivables ?? null, precision }),
    ratio({ id: "efficiency.asset-turnover", label: "Asset turnover", formula: "revenue / averageTotalAssets", numerator: revenue, denominator: average.averageTotalAssets ?? null, precision }),
    ratio({ id: "cashflow.operating-cash-flow", label: "Operating cash flow ratio", formula: "operatingCashFlow / currentLiabilities", numerator: cfo, denominator: currentLiabilities, precision })
  ];
  const freeCashFlow = cfo !== null && capex !== null ? cfo.subtract(capex) : null;
  const freeCashFlowResult = Object.freeze({
    id: "cashflow.free-cash-flow", label: "Free cash flow", formula: "operatingCashFlow - capitalExpenditures",
    value: freeCashFlow === null ? null : freeCashFlow.toString(), unit: "money",
    status: freeCashFlow === null ? "insufficient-data" : "calculated",
    reason: freeCashFlow === null ? "Operating cash flow and capital expenditures are both required." : null,
    inputs: Object.freeze({ operatingCashFlow: cfo === null ? null : cfo.toString(), capitalExpenditures: capex === null ? null : capex.toString() })
  });
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.5.0", precision, ratios: Object.freeze(ratios), cashFlow: freeCashFlowResult,
    trace: Object.freeze(["validate-precision", "validate-financial-input-sections", "derive-gross-profit-if-available", "calculate-ratios-with-decimal-division", "report-missing-or-undefined-denominators"]) });
}
