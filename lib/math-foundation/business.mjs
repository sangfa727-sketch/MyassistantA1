import { Decimal, MathFoundationError } from "./decimal.mjs";
import { formatFixed, roundDecimal, ROUNDING_MODES } from "./rounding.mjs";
import { assertPlainDataObject } from "./input-validation.mjs";

const FORMULAS = Object.freeze({
  "business.gross-profit": {
    version: "1.0.0", category: "business", description: "Gross profit = revenue - cost of goods sold.", definition: "revenue - costOfGoodsSold",
    inputs: ["revenue", "costOfGoodsSold"], outputs: ["grossProfit"], units: { grossProfit: "money" },
    compute: ({ revenue, costOfGoodsSold }) => ({ grossProfit: revenue.subtract(costOfGoodsSold) })
  },
  "business.gross-margin-percent": {
    version: "1.0.0", category: "business", description: "Gross margin (%) = gross profit / revenue × 100.", definition: "(revenue - costOfGoodsSold) / revenue * 100",
    inputs: ["revenue", "costOfGoodsSold"], outputs: ["grossProfit", "grossMarginPercent"], units: { grossProfit: "money", grossMarginPercent: "percent" },
    compute: ({ revenue, costOfGoodsSold }, precision) => {
      if (revenue.compare("0") === 0) throw new MathFoundationError("ZERO_REVENUE", "Gross margin is undefined when revenue is zero.");
      const grossProfit = revenue.subtract(costOfGoodsSold);
      const ratio = grossProfit.divide(revenue, precision);
      return { values: { grossProfit, grossMarginPercent: ratio.value.multiply("100") }, exact: ratio.exact };
    }
  },
  "business.markup-percent": {
    version: "1.0.0", category: "business", description: "Markup (%) = (selling price - cost) / cost × 100.", definition: "(sellingPrice - cost) / cost * 100",
    inputs: ["sellingPrice", "cost"], outputs: ["profit", "markupPercent"], units: { profit: "money", markupPercent: "percent" },
    compute: ({ sellingPrice, cost }, precision) => {
      if (cost.compare("0") === 0) throw new MathFoundationError("ZERO_COST", "Markup is undefined when cost is zero.");
      const profit = sellingPrice.subtract(cost);
      const ratio = profit.divide(cost, precision);
      return { values: { profit, markupPercent: ratio.value.multiply("100") }, exact: ratio.exact };
    }
  },
  "business.price-from-markup": {
    version: "1.0.0", category: "business", description: "Selling price = cost × (1 + markup percentage / 100).", definition: "cost * (1 + markupPercent / 100)",
    inputs: ["cost", "markupPercent"], outputs: ["sellingPrice", "markupAmount"], units: { sellingPrice: "money", markupAmount: "money" },
    compute: ({ cost, markupPercent }, precision) => {
      const division = cost.multiply(markupPercent).divide("100", precision);
      const markupAmount = division.value;
      return { values: { sellingPrice: cost.add(markupAmount), markupAmount }, exact: division.exact };
    }
  },
  "business.price-from-margin": {
    version: "1.0.0", category: "business", description: "Selling price = cost / (1 - target gross margin / 100).", definition: "cost / (1 - targetMarginPercent / 100)",
    inputs: ["cost", "targetMarginPercent"], outputs: ["sellingPrice", "grossProfit"], units: { sellingPrice: "money", grossProfit: "money" },
    compute: ({ cost, targetMarginPercent }, precision) => {
      if (targetMarginPercent.compare("100") >= 0 || targetMarginPercent.compare("0") < 0) {
        throw new MathFoundationError("INVALID_TARGET_MARGIN", "Target margin must be at least 0 and below 100 percent.");
      }
      // Keep (100 - margin) exact before division. Dividing margin by 100 first
      // can round a valid near-100% margin to 100%, creating a false zero denominator.
      const numerator = cost.multiply("100");
      const denominator = Decimal.from("100").subtract(targetMarginPercent);
      const division = numerator.divide(denominator, precision);
      const sellingPrice = division.value;
      return { values: { sellingPrice, grossProfit: sellingPrice.subtract(cost) }, exact: division.exact };
    }
  },
  "business.discount-price": {
    version: "1.0.0", category: "business", description: "Discounted price = list price × (1 - discount percentage / 100).", definition: "listPrice * (1 - discountPercent / 100)",
    inputs: ["listPrice", "discountPercent"], outputs: ["discountAmount", "discountedPrice"], units: { discountAmount: "money", discountedPrice: "money" },
    compute: ({ listPrice, discountPercent }, precision) => {
      if (discountPercent.compare("0") < 0 || discountPercent.compare("100") > 0) throw new MathFoundationError("INVALID_DISCOUNT", "Discount must be between 0 and 100 percent.");
      const division = listPrice.multiply(discountPercent).divide("100", precision);
      const discountAmount = division.value;
      return { values: { discountAmount, discountedPrice: listPrice.subtract(discountAmount) }, exact: division.exact };
    }
  },
  "finance.tax-exclusive": {
    version: "1.0.0", category: "finance", description: "Tax-exclusive total = taxable amount + (taxable amount × tax rate / 100).", definition: "taxableAmount + taxableAmount * taxRatePercent / 100",
    inputs: ["taxableAmount", "taxRatePercent"], outputs: ["taxAmount", "totalIncludingTax"], units: { taxAmount: "money", totalIncludingTax: "money" },
    compute: ({ taxableAmount, taxRatePercent }, precision) => {
      if (taxRatePercent.compare("0") < 0) throw new MathFoundationError("INVALID_TAX_RATE", "Tax rate cannot be negative.");
      const division = taxableAmount.multiply(taxRatePercent).divide("100", precision);
      const taxAmount = division.value;
      return { values: { taxAmount, totalIncludingTax: taxableAmount.add(taxAmount) }, exact: division.exact };
    }
  },
  "finance.simple-interest": {
    version: "1.0.0", category: "finance", description: "Simple interest = principal × annual rate × time in years / 100.", definition: "principal * annualRatePercent * timeYears / 100",
    inputs: ["principal", "annualRatePercent", "timeYears"], outputs: ["interest", "amount"], units: { interest: "money", amount: "money" },
    compute: ({ principal, annualRatePercent, timeYears }, precision) => {
      if (annualRatePercent.compare("0") < 0 || timeYears.compare("0") < 0) throw new MathFoundationError("INVALID_INTEREST_INPUT", "Rate and time cannot be negative.");
      const division = principal.multiply(annualRatePercent).multiply(timeYears).divide("100", precision);
      const interest = division.value;
      return { values: { interest, amount: principal.add(interest) }, exact: division.exact };
    }
  },
  "accounting.accounting-equation": {
    version: "1.0.0", category: "accounting", description: "Assets = liabilities + equity; the difference must be zero.", definition: "assets - (liabilities + equity) = 0",
    inputs: ["assets", "liabilities", "equity"], outputs: ["liabilitiesAndEquity", "balanceDifference", "balanced"],
    units: { liabilitiesAndEquity: "money", balanceDifference: "decimal", balanced: "boolean" },
    compute: ({ assets, liabilities, equity }) => {
      for (const [name, value] of Object.entries({ assets, liabilities })) {
        if (value.compare("0") < 0) throw new MathFoundationError("NEGATIVE_ACCOUNT_TOTAL", name + " cannot be negative in an aggregate accounting equation.");
      }
      const liabilitiesAndEquity = liabilities.add(equity);
      const balanceDifference = assets.subtract(liabilitiesAndEquity);
      return { liabilitiesAndEquity, balanceDifference, balanced: balanceDifference.compare("0") === 0 };
    }
  },
  "accounting.debit-credit-balance": {
    version: "1.0.0", category: "accounting", description: "A balanced journal entry or trial balance has equal total debits and credits.", definition: "totalDebits - totalCredits = 0",
    inputs: ["totalDebits", "totalCredits"], outputs: ["balanceDifference", "balanced"],
    units: { balanceDifference: "decimal", balanced: "boolean" },
    compute: ({ totalDebits, totalCredits }) => {
      if (totalDebits.compare("0") < 0 || totalCredits.compare("0") < 0) throw new MathFoundationError("NEGATIVE_DEBIT_CREDIT", "Debit and credit totals cannot be negative.");
      const balanceDifference = totalDebits.subtract(totalCredits);
      return { balanceDifference, balanced: balanceDifference.compare("0") === 0 };
    }
  },
  "accounting.balance-sheet": {
    version: "1.0.0", category: "accounting", description: "A classified balance sheet totals assets, liabilities and equity and verifies that both sides agree.", definition: "currentAssets + nonCurrentAssets = currentLiabilities + nonCurrentLiabilities + contributedCapital + retainedEarnings",
    inputs: ["currentAssets", "nonCurrentAssets", "currentLiabilities", "nonCurrentLiabilities", "contributedCapital", "retainedEarnings"],
    outputs: ["totalAssets", "totalLiabilities", "totalEquity", "liabilitiesAndEquity", "balanceDifference", "balanced"],
    units: { totalAssets: "money", totalLiabilities: "money", totalEquity: "money", liabilitiesAndEquity: "money", balanceDifference: "decimal", balanced: "boolean" },
    compute: ({ currentAssets, nonCurrentAssets, currentLiabilities, nonCurrentLiabilities, contributedCapital, retainedEarnings }) => {
      for (const [name, value] of Object.entries({ currentAssets, nonCurrentAssets, currentLiabilities, nonCurrentLiabilities, contributedCapital })) {
        if (value.compare("0") < 0) throw new MathFoundationError("NEGATIVE_BALANCE_SHEET_TOTAL", name + " cannot be negative.");
      }
      const totalAssets = currentAssets.add(nonCurrentAssets);
      const totalLiabilities = currentLiabilities.add(nonCurrentLiabilities);
      const totalEquity = contributedCapital.add(retainedEarnings);
      const liabilitiesAndEquity = totalLiabilities.add(totalEquity);
      const balanceDifference = totalAssets.subtract(liabilitiesAndEquity);
      return { totalAssets, totalLiabilities, totalEquity, liabilitiesAndEquity, balanceDifference, balanced: balanceDifference.compare("0") === 0 };
    }
  }
});

export function listBusinessFormulas() {
  return Object.entries(FORMULAS).map(([id, formula]) => Object.freeze({
    id, version: formula.version, category: formula.category, description: formula.description,
    definition: formula.definition, provenance: "A1 Math Foundation built-in formula registry",
    inputs: Object.freeze([...formula.inputs]), outputs: Object.freeze([...formula.outputs]), units: Object.freeze({ ...formula.units })
  }));
}

export function calculateBusinessFormula(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_FORMULA_REQUEST",
    unexpectedCode: "UNEXPECTED_FORMULA_FIELD",
    allowedFields: ["formulaId", "inputs", "precision", "currencyScale", "roundingMode"],
    label: "Formula request"
  });
  const { formulaId, inputs, precision = 18, currencyScale = 2, roundingMode = "half-away-from-zero" } = input;
  const formula = FORMULAS[formulaId];
  if (!formula) throw new MathFoundationError("UNKNOWN_FORMULA", "The requested business formula is not registered.");
  assertPlainDataObject(inputs, {
    invalidCode: "INVALID_INPUTS",
    unexpectedCode: "UNEXPECTED_INPUT",
    allowedFields: formula.inputs,
    label: "Formula inputs"
  });
  if (!Number.isInteger(precision) || precision < 0 || precision > 30) throw new MathFoundationError("INVALID_PRECISION", "Precision must be an integer from 0 to 30.");
  if (!Number.isInteger(currencyScale) || currencyScale < 0 || currencyScale > 8) throw new MathFoundationError("INVALID_CURRENCY_SCALE", "Currency scale must be an integer from 0 to 8.");
  if (!ROUNDING_MODES.includes(roundingMode)) throw new MathFoundationError("INVALID_ROUNDING_MODE", "Unsupported rounding mode.");

  const expected = new Set(formula.inputs);
  for (const key of Object.keys(inputs)) if (!expected.has(key)) throw new MathFoundationError("UNEXPECTED_INPUT", "Unexpected formula input: " + key + ".");
  for (const key of formula.inputs) if (!Object.hasOwn(inputs, key)) throw new MathFoundationError("MISSING_INPUT", "Missing formula input: " + key + ".");

  const parsed = Object.fromEntries(formula.inputs.map(key => [key, Decimal.from(inputs[key])]));
  const computed = formula.compute(parsed, precision);
  const values = computed.values || computed;
  const outputs = {};
  const roundedOutputs = [];
  for (const key of formula.outputs) {
    if (formula.units[key] === "boolean") {
      if (typeof values[key] !== "boolean") throw new MathFoundationError("INVALID_FORMULA_OUTPUT", "Boolean formula outputs must be boolean values.");
      outputs[key] = values[key];
      continue;
    }
    const value = Decimal.from(values[key]);
    if (formula.units[key] === "money") {
      const rounded = roundDecimal(value, currencyScale, roundingMode);
      if (rounded.compare(value) !== 0) roundedOutputs.push(key);
      outputs[key] = formatFixed(rounded, currencyScale);
    } else {
      outputs[key] = value.toString();
    }
  }

  return Object.freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    formula: Object.freeze({ id: formulaId, version: formula.version, category: formula.category }),
    inputs: Object.freeze(Object.fromEntries(formula.inputs.map(key => [key, parsed[key].toString()]))),
    outputs: Object.freeze(outputs),
    exact: computed.exact !== false && roundedOutputs.length === 0,
    roundedOutputs: Object.freeze(roundedOutputs),
    precision,
    rounding: Object.freeze({ moneyScale: currencyScale, mode: roundingMode }),
    trace: Object.freeze(["validate-formula-version", "parse-decimal-inputs", "compute-registered-formula", "apply-explicit-money-rounding", "serialize-results"])
  });
}
