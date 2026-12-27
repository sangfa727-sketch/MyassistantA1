import test from "node:test";
import assert from "node:assert/strict";
import { calculateBusinessFormula, listBusinessFormulas } from "../lib/math-foundation/business.mjs";
import { roundDecimal, formatFixed } from "../lib/math-foundation/rounding.mjs";
import { Decimal } from "../lib/math-foundation/decimal.mjs";

test("formula registry exposes stable versioned metadata", () => {
  const formulas = listBusinessFormulas();
  assert.ok(formulas.length >= 8);
  assert.ok(formulas.every(item => item.version === "1.0.0" && item.id && item.definition && item.provenance && item.inputs.length && item.outputs.length));
  assert.throws(() => { formulas[0].inputs.push("mutated"); });
});

test("gross profit and gross margin are distinct from markup", () => {
  const profit = calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: { revenue: "150", costOfGoodsSold: "90" } });
  assert.equal(profit.outputs.grossProfit, "60.00");
  const margin = calculateBusinessFormula({ formulaId: "business.gross-margin-percent", inputs: { revenue: "150", costOfGoodsSold: "90" } });
  assert.equal(margin.outputs.grossMarginPercent, "40");
  const markup = calculateBusinessFormula({ formulaId: "business.markup-percent", inputs: { sellingPrice: "150", cost: "90" } });
  assert.equal(markup.outputs.markupPercent, "66.6666666666666667");
});

test("price-from-margin and price-from-markup use different formulas", () => {
  const margin = calculateBusinessFormula({ formulaId: "business.price-from-margin", inputs: { cost: "60", targetMarginPercent: "40" } });
  const markup = calculateBusinessFormula({ formulaId: "business.price-from-markup", inputs: { cost: "60", markupPercent: "40" } });
  assert.equal(margin.outputs.sellingPrice, "100.00");
  assert.equal(markup.outputs.sellingPrice, "84.00");
});

test("discount and tax calculations validate percentage boundaries and rounding", () => {
  const discount = calculateBusinessFormula({ formulaId: "business.discount-price", inputs: { listPrice: "100", discountPercent: "15" } });
  assert.equal(discount.outputs.discountAmount, "15.00");
  assert.equal(discount.outputs.discountedPrice, "85.00");
  assert.equal(discount.exact, true);
  const fractional = calculateBusinessFormula({ formulaId: "business.discount-price", inputs: { listPrice: "0.10", discountPercent: "15" } });
  assert.equal(fractional.outputs.discountAmount, "0.02");
  assert.equal(fractional.exact, false);
  assert.deepEqual(fractional.roundedOutputs, ["discountAmount", "discountedPrice"]);
  const tax = calculateBusinessFormula({ formulaId: "finance.tax-exclusive", inputs: { taxableAmount: "100", taxRatePercent: "5" } });
  assert.equal(tax.outputs.taxAmount, "5.00");
  assert.equal(tax.outputs.totalIncludingTax, "105.00");
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.discount-price", inputs: { listPrice: "100", discountPercent: "101" } }), { code: "INVALID_DISCOUNT" });
});

test("requested precision is applied consistently to financial formula divisions", () => {
  const low = calculateBusinessFormula({ formulaId: "business.price-from-markup", inputs: { cost: "1", markupPercent: "33.3333" }, precision: 2, currencyScale: 4 });
  const high = calculateBusinessFormula({ formulaId: "business.price-from-markup", inputs: { cost: "1", markupPercent: "33.3333" }, precision: 6, currencyScale: 6 });
  assert.equal(low.outputs.markupAmount, "0.3300");
  assert.equal(high.outputs.markupAmount, "0.333333");
  assert.equal(low.exact, false);
  assert.equal(high.exact, true);
});

test("simple interest is deterministic and uses decimal arithmetic", () => {
  const result = calculateBusinessFormula({ formulaId: "finance.simple-interest", inputs: { principal: "1000", annualRatePercent: "12", timeYears: "2.5" } });
  assert.equal(result.outputs.interest, "300.00");
  assert.equal(result.outputs.amount, "1300.00");
});

test("rounding modes cover midpoint, negative, floor and ceiling cases", () => {
  assert.equal(formatFixed(roundDecimal(Decimal.from("1.245"), 2, "half-away-from-zero"), 2), "1.25");
  assert.equal(formatFixed(roundDecimal(Decimal.from("1.245"), 2, "half-even"), 2), "1.24");
  assert.equal(formatFixed(roundDecimal(Decimal.from("-1.241"), 2, "floor"), 2), "-1.25");
  assert.equal(formatFixed(roundDecimal(Decimal.from("1.241"), 2, "ceiling"), 2), "1.25");
  assert.equal(formatFixed(roundDecimal(Decimal.from("-1.249"), 2, "toward-zero"), 2), "-1.24");
});

test("formula calls reject missing, extra, inherited and unsafe inputs", () => {
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: { revenue: "10" } }), { code: "MISSING_INPUT" });
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: { revenue: "10", costOfGoodsSold: "5", extra: "1" } }), { code: "UNEXPECTED_INPUT" });
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: Object.create({ revenue: "10", costOfGoodsSold: "5" }) }), { code: "INVALID_INPUTS" });
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: { revenue: 0.1, costOfGoodsSold: "5" } }), { code: "UNSAFE_NUMBER" });
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-margin-percent", inputs: { revenue: "0", costOfGoodsSold: "1" } }), { code: "ZERO_REVENUE" });
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.price-from-margin", inputs: { cost: "10", targetMarginPercent: "100" } }), { code: "INVALID_TARGET_MARGIN" });
});

test("price-from-margin preserves valid margins extremely close to 100 percent", () => {
  const result = calculateBusinessFormula({
    formulaId: "business.price-from-margin",
    inputs: { cost: "1", targetMarginPercent: "99.999999999999999999" }
  });
  assert.equal(result.outputs.sellingPrice, "100000000000000000000.00");
  assert.equal(result.exact, true);
});

test("accounting equation verifies assets against liabilities and equity", () => {
  const balanced = calculateBusinessFormula({
    formulaId: "accounting.accounting-equation",
    inputs: { assets: "1500", liabilities: "900", equity: "600" }
  });
  assert.equal(balanced.outputs.liabilitiesAndEquity, "1500.00");
  assert.equal(balanced.outputs.balanceDifference, "0");
  assert.equal(balanced.outputs.balanced, true);

  const unbalanced = calculateBusinessFormula({
    formulaId: "accounting.accounting-equation",
    inputs: { assets: "1500", liabilities: "900", equity: "599.99" }
  });
  assert.equal(unbalanced.outputs.balanceDifference, "0.01");
  assert.equal(unbalanced.outputs.balanced, false);
  assert.throws(() => calculateBusinessFormula({
    formulaId: "accounting.accounting-equation",
    inputs: { assets: "-1", liabilities: "0", equity: "1" }
  }), { code: "NEGATIVE_ACCOUNT_TOTAL" });
});

test("debit and credit totals must balance and reject negative totals", () => {
  const balanced = calculateBusinessFormula({
    formulaId: "accounting.debit-credit-balance",
    inputs: { totalDebits: "250.50", totalCredits: "250.50" }
  });
  assert.equal(balanced.outputs.balanceDifference, "0");
  assert.equal(balanced.outputs.balanced, true);

  const unbalanced = calculateBusinessFormula({
    formulaId: "accounting.debit-credit-balance",
    inputs: { totalDebits: "250.50", totalCredits: "249.50" }
  });
  assert.equal(unbalanced.outputs.balanceDifference, "1");
  assert.equal(unbalanced.outputs.balanced, false);
  assert.throws(() => calculateBusinessFormula({
    formulaId: "accounting.debit-credit-balance",
    inputs: { totalDebits: "-1", totalCredits: "0" }
  }), { code: "NEGATIVE_DEBIT_CREDIT" });
});

test("balance sheet totals current and non-current accounts and allows accumulated losses", () => {
  const result = calculateBusinessFormula({
    formulaId: "accounting.balance-sheet",
    inputs: {
      currentAssets: "800", nonCurrentAssets: "1200",
      currentLiabilities: "300", nonCurrentLiabilities: "500",
      contributedCapital: "1500", retainedEarnings: "-300"
    }
  });
  assert.equal(result.outputs.totalAssets, "2000.00");
  assert.equal(result.outputs.totalLiabilities, "800.00");
  assert.equal(result.outputs.totalEquity, "1200.00");
  assert.equal(result.outputs.liabilitiesAndEquity, "2000.00");
  assert.equal(result.outputs.balanceDifference, "0");
  assert.equal(result.outputs.balanced, true);
  assert.throws(() => calculateBusinessFormula({
    formulaId: "accounting.balance-sheet",
    inputs: {
      currentAssets: "-1", nonCurrentAssets: "0",
      currentLiabilities: "0", nonCurrentLiabilities: "0",
      contributedCapital: "1", retainedEarnings: "0"
    }
  }), { code: "NEGATIVE_BALANCE_SHEET_TOTAL" });
});

test("accounting formulas are listed with accounting category and typed boolean outputs", () => {
  const formulas = listBusinessFormulas().filter(item => item.category === "accounting");
  assert.deepEqual(formulas.map(item => item.id).sort(), [
    "accounting.accounting-equation",
    "accounting.balance-sheet",
    "accounting.debit-credit-balance"
  ]);
});

test("accounting checks preserve negative equity and expose sub-cent imbalances", () => {
  const negativeEquity = calculateBusinessFormula({
    formulaId: "accounting.accounting-equation",
    inputs: { assets: "80", liabilities: "100", equity: "-20" }
  });
  assert.equal(negativeEquity.outputs.balanced, true);
  assert.equal(negativeEquity.outputs.balanceDifference, "0");

  const smallDifference = calculateBusinessFormula({
    formulaId: "accounting.debit-credit-balance",
    inputs: { totalDebits: "100.004", totalCredits: "100" }
  });
  assert.equal(smallDifference.outputs.balanceDifference, "0.004");
  assert.equal(smallDifference.outputs.balanced, false);
});
test("formula request and input objects reject hostile properties before reading values", () => {
  let topLevelGetterExecuted = false;
  const hostileRequest = Object.defineProperty({}, "formulaId", {
    enumerable: true,
    get() { topLevelGetterExecuted = true; return "business.gross-profit"; }
  });
  assert.throws(() => calculateBusinessFormula(hostileRequest), { code: "INVALID_FORMULA_REQUEST" });
  assert.equal(topLevelGetterExecuted, false);

  let inputGetterExecuted = false;
  const hostileInputs = Object.defineProperties({}, {
    revenue: { enumerable: true, get() { inputGetterExecuted = true; return "10"; } },
    costOfGoodsSold: { enumerable: true, value: "5" }
  });
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: hostileInputs }), { code: "INVALID_INPUTS" });
  assert.equal(inputGetterExecuted, false);

  const symbolInputs = { revenue: "10", costOfGoodsSold: "5" };
  symbolInputs[Symbol("hidden")] = "1";
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: symbolInputs }), { code: "INVALID_INPUTS" });

  const hiddenInputs = { revenue: "10", costOfGoodsSold: "5" };
  Object.defineProperty(hiddenInputs, "hidden", { value: "1", enumerable: false });
  assert.throws(() => calculateBusinessFormula({ formulaId: "business.gross-profit", inputs: hiddenInputs }), { code: "INVALID_INPUTS" });

  assert.throws(() => calculateBusinessFormula({
    formulaId: "business.gross-profit", inputs: { revenue: "10", costOfGoodsSold: "5" }, extra: true
  }), { code: "UNEXPECTED_FORMULA_FIELD" });
});
