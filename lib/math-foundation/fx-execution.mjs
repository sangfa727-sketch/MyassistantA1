import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const positive = (value, field) => {
  let parsed;
  try { parsed = Decimal.from(value); } catch { fail("INVALID_EXECUTION_VALUE", field + " must be a valid decimal string or safe integer."); }
  if (parsed.compare("0") <= 0) fail("INVALID_EXECUTION_VALUE", field + " must be greater than zero.");
  return parsed;
};
const currency = value => {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) fail("INVALID_EXECUTION_CURRENCY", "accountCurrency must be a three-letter uppercase currency code.");
  return value;
};

/**
 * Measure signed execution slippage against caller-supplied decision/reference prices.
 * Positive slippage is adverse; negative slippage is price improvement.
 * Uses base-currency units and an explicit quote-to-account conversion rate.
 */
export function analyzeFxExecutionQuality(input = {}) {
  if (!plain(input)) fail("INVALID_EXECUTION_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) if (!["pair", "fills", "quoteToAccountRate", "accountCurrency", "precision"].includes(key)) fail("UNEXPECTED_EXECUTION_FIELD", "Unexpected field: " + key + ".");
  if (typeof input.pair !== "string" || !/^[A-Z]{3}\/?[A-Z]{3}$/.test(input.pair)) fail("INVALID_EXECUTION_PAIR", "pair must be a six-letter uppercase FX pair, optionally separated by '/'.");
  const pair = input.pair.replace("/", "");
  const accountCurrency = currency(input.accountCurrency);
  const conversion = positive(input.quoteToAccountRate, "quoteToAccountRate");
  const precision = input.precision ?? 8;
  if (!Number.isInteger(precision) || precision < 0 || precision > 18) fail("INVALID_PRECISION", "precision must be an integer from 0 to 18.");
  const fills = input.fills;
  if (!Array.isArray(fills) || fills.length < 1 || fills.length > 1000) fail("INVALID_EXECUTION_FILLS", "fills must contain 1 to 1000 execution fills.");
  const ids = new Set();
  let totalUnits = Decimal.from("0");
  let signedQuoteCost = Decimal.from("0");
  let adverseQuoteCost = Decimal.from("0");
  let favorableQuoteBenefit = Decimal.from("0");
  let weightedSlippage = Decimal.from("0");
  let adverseCount = 0;
  let favorableCount = 0;
  let atReferenceCount = 0;
  const results = [];

  for (let index = 0; index < fills.length; index += 1) {
    if (!Object.hasOwn(fills, index)) fail("INVALID_EXECUTION_FILLS", "fills cannot contain sparse entries.");
    const fill = fills[index];
    if (!plain(fill)) fail("INVALID_EXECUTION_FILL", "Each fill must be a plain object.");
    for (const key of Object.keys(fill)) if (!["id", "side", "referencePrice", "fillPrice", "baseUnits", "pipSize"].includes(key)) fail("UNEXPECTED_EXECUTION_FILL_FIELD", "Unexpected fill field: " + key + ".");
    if (typeof fill.id !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(fill.id) || ids.has(fill.id)) fail("INVALID_EXECUTION_FILL_ID", "Each fill id must be unique and contain 1 to 64 safe characters.");
    ids.add(fill.id);
    if (fill.side !== "buy" && fill.side !== "sell") fail("INVALID_EXECUTION_SIDE", "Fill side must be buy or sell.");
    const reference = positive(fill.referencePrice, "referencePrice");
    const actual = positive(fill.fillPrice, "fillPrice");
    const units = positive(fill.baseUnits, "baseUnits");
    const pip = positive(fill.pipSize, "pipSize");
    const rawDifference = actual.subtract(reference);
    const signedDifference = fill.side === "buy" ? rawDifference : rawDifference.multiply("-1");
    const signedPips = signedDifference.divide(pip, precision + 4).value;
    const quoteCost = signedDifference.multiply(units);
    totalUnits = totalUnits.add(units);
    signedQuoteCost = signedQuoteCost.add(quoteCost);
    weightedSlippage = weightedSlippage.add(signedPips.multiply(units));
    if (signedDifference.compare("0") > 0) { adverseCount += 1; adverseQuoteCost = adverseQuoteCost.add(quoteCost); }
    else if (signedDifference.compare("0") < 0) { favorableCount += 1; favorableQuoteBenefit = favorableQuoteBenefit.add(quoteCost.multiply("-1")); }
    else atReferenceCount += 1;
    results.push(Object.freeze({
      id: fill.id, side: fill.side, referencePrice: reference.toString(), fillPrice: actual.toString(),
      baseUnits: units.toString(), pipSize: pip.toString(), signedSlippagePips: signedPips.toString(),
      signedSlippageCostQuote: quoteCost.toString(),
      execution: signedDifference.compare("0") > 0 ? "adverse" : signedDifference.compare("0") < 0 ? "price-improved" : "at-reference"
    }));
  }

  const signedCostAccount = signedQuoteCost.multiply(conversion).divide("1", precision);
  const adverseCostAccount = adverseQuoteCost.multiply(conversion).divide("1", precision);
  const favorableBenefitAccount = favorableQuoteBenefit.multiply(conversion).divide("1", precision);
  const absoluteCostAccount = adverseQuoteCost.add(favorableQuoteBenefit).multiply(conversion).divide("1", precision);
  const weightedAveragePips = weightedSlippage.divide(totalUnits, precision + 4);
  const netCost = signedCostAccount.value;
  return Object.freeze({
    ok: true, pair, accountCurrency, quoteToAccountRate: conversion.toString(), precision,
    fillCount: fills.length, totalBaseUnits: totalUnits.toString(),
    adverseFillCount: adverseCount, priceImprovedFillCount: favorableCount, atReferenceFillCount: atReferenceCount,
    weightedAverageSlippagePips: weightedAveragePips.value.toString(),
    grossAdverseSlippageCostAccount: adverseCostAccount.value.toString(),
    grossPriceImprovementBenefitAccount: favorableBenefitAccount.value.toString(),
    netSlippageCostAccount: netCost.toString(),
    absoluteSlippageCostAccount: absoluteCostAccount.value.toString(),
    executionQuality: netCost.compare("0") > 0 ? "net-adverse" : netCost.compare("0") < 0 ? "net-price-improved" : "at-reference",
    fills: Object.freeze(results),
    methodology: Object.freeze({
      reference: "Caller-supplied decision/reference price; this function does not infer broker quotes or benchmark timing.",
      sign: "Positive signed slippage is adverse; negative signed slippage is price improvement.",
      cost: "Signed price difference multiplied by base-currency units, converted using the explicit quote-to-account rate.",
      limitations: "Excludes commissions, spread attribution, market impact models, latency causality and market-data validation; avoid double-counting costs already included elsewhere."
    }),
    trace: Object.freeze(["validate-fx-pair-and-explicit-conversion", "validate-unique-fill-records", "measure-side-adjusted-price-difference", "convert-slippage-cost-to-account-currency", "aggregate-weighted-execution-quality"])
  });
}
