import test from "node:test";
import assert from "node:assert/strict";
import { runEvaluationSuite } from "../lib/evaluation/core.mjs";
import { calculateBusinessFormula } from "../lib/math-foundation/business.mjs";

// Expected values are fixed decimal/string fixtures independently derived from the
// documented formulas. Do not calculate expected values with the engine under test.
const suite = {
  id: "business-accounting.core",
  version: "1.0.0",
  cases: [
    {
      id: "gross-profit-basic",
      input: { formulaId: "business.gross-profit", inputs: { revenue: "150", costOfGoodsSold: "90" } },
      expected: { outputs: { grossProfit: "60.00" }, exact: true, roundedOutputs: [] }
    },
    {
      id: "gross-margin-percent",
      input: { formulaId: "business.gross-margin-percent", inputs: { revenue: "150", costOfGoodsSold: "90" } },
      expected: { outputs: { grossProfit: "60.00", grossMarginPercent: "40" }, exact: true, roundedOutputs: [] }
    },
    {
      id: "markup-percent-nonterminating",
      input: { formulaId: "business.markup-percent", inputs: { sellingPrice: "150", cost: "90" } },
      expected: { outputs: { profit: "60.00", markupPercent: "66.6666666666666667" }, exact: false, roundedOutputs: [] }
    },
    {
      id: "discount-sub-cent-rounding",
      input: { formulaId: "business.discount-price", inputs: { listPrice: "0.10", discountPercent: "15" } },
      expected: { outputs: { discountAmount: "0.02", discountedPrice: "0.09" }, exact: false, roundedOutputs: ["discountAmount", "discountedPrice"] }
    },
    {
      id: "tax-inclusive-total",
      input: { formulaId: "finance.tax-exclusive", inputs: { taxableAmount: "100", taxRatePercent: "5" } },
      expected: { outputs: { taxAmount: "5.00", totalIncludingTax: "105.00" }, exact: true, roundedOutputs: [] }
    },
    {
      id: "accounting-equation-balanced",
      input: { formulaId: "accounting.accounting-equation", inputs: { assets: "1500", liabilities: "900", equity: "600" } },
      expected: { outputs: { liabilitiesAndEquity: "1500.00", balanceDifference: "0", balanced: true }, exact: true, roundedOutputs: [] }
    },
    {
      id: "debit-credit-unbalanced",
      input: { formulaId: "accounting.debit-credit-balance", inputs: { totalDebits: "250.50", totalCredits: "249.50" } },
      expected: { outputs: { balanceDifference: "1", balanced: false }, exact: true, roundedOutputs: [] }
    },
    {
      id: "balance-sheet-balanced",
      input: {
        formulaId: "accounting.balance-sheet",
        inputs: {
          currentAssets: "800", nonCurrentAssets: "1200",
          currentLiabilities: "300", nonCurrentLiabilities: "500",
          contributedCapital: "1500", retainedEarnings: "-300"
        }
      },
      expected: {
        outputs: {
          totalAssets: "2000.00", totalLiabilities: "800.00", totalEquity: "1200.00",
          liabilitiesAndEquity: "2000.00", balanceDifference: "0", balanced: true
        },
        exact: true, roundedOutputs: []
      }
    }
  ]
};

function evaluate(input) {
  const result = calculateBusinessFormula(input);
  return {
    outputs: { ...result.outputs },
    exact: result.exact,
    roundedOutputs: [...result.roundedOutputs]
  };
}

test("business and accounting evaluation fixtures pass against the decimal engine", () => {
  const report = runEvaluationSuite(suite, evaluate);
  assert.deepEqual(report.summary, {
    total: 8, passed: 8, failed: 0, errors: 0, passRate: 1
  });
  assert.ok(report.results.every(item => item.status === "passed"));
});

test("business/accounting evaluation suite identity and case evidence are stable", () => {
  const report = runEvaluationSuite(suite, evaluate);
  assert.deepEqual(report.suite, { id: "business-accounting.core", version: "1.0.0" });
  assert.deepEqual(report.results.map(item => item.id), suite.cases.map(item => item.id));
});
