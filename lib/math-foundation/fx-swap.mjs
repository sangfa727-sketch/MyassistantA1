import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = ["pair", "lots", "contractSize", "price", "positionDirection", "annualFinancingRatePercent", "rolloverDays", "dayCountBasis", "quoteToAccountRate", "accountCurrency", "precision"];
const validateFields = input => {
  if (!plain(input)) fail("INVALID_FX_SWAP_INPUT", "FX swap input must be a plain object.");
  for (const key of Object.keys(input)) if (!fields.includes(key)) fail("UNEXPECTED_FX_SWAP_FIELD", "Unexpected FX swap field: " + key + ".");
};
const positive = (value, field) => {
  const result = Decimal.from(value);
  if (result.compare("0") <= 0) fail("INVALID_FX_SWAP_VALUE", field + " must be greater than zero.");
  return result;
};
const currency = value => {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) fail("INVALID_CURRENCY_CODE", "accountCurrency must be a three-letter uppercase currency code.");
  return value;
};
const parsePair = value => {
  if (typeof value !== "string") fail("INVALID_FX_PAIR", "pair must be a six-letter FX pair.");
  const symbol = value.replace("/", "");
  if (!/^[A-Z]{6}$/.test(symbol)) fail("INVALID_FX_PAIR", "pair must contain two three-letter uppercase currency codes.");
  return { symbol, baseCurrency: symbol.slice(0, 3), quoteCurrency: symbol.slice(3, 6) };
};
const precisionCheck = value => {
  if (!Number.isInteger(value) || value < 0 || value > 26) fail("INVALID_PRECISION", "precision must be an integer from 0 to 26.");
};

/**
 * Estimate overnight financing from an explicitly supplied signed annual rate.
 * Positive rates are debits; negative rates are credits. This generic rate model
 * does not infer broker-specific swap points, triple-rollover calendars or holidays.
 */
export function calculateFxSwapRollover({
  pair: pairInput, lots, contractSize = "100000", price, positionDirection,
  annualFinancingRatePercent, rolloverDays = 1, dayCountBasis = 360,
  quoteToAccountRate, accountCurrency, precision = 8
} = {}) {
  validateFields(arguments[0] ?? {});
  precisionCheck(precision);
  const instrument = parsePair(pairInput);
  const lotCount = positive(lots, "lots");
  const contract = positive(contractSize, "contractSize");
  const marketPrice = positive(price, "price");
  if (!["long", "short"].includes(positionDirection)) fail("INVALID_TRADE_DIRECTION", "positionDirection must be long or short.");
  const rate = Decimal.from(annualFinancingRatePercent);
  if (!Number.isInteger(rolloverDays) || rolloverDays < 1 || rolloverDays > 366) fail("INVALID_ROLLOVER_DAYS", "rolloverDays must be an integer from 1 to 366.");
  if (![360, 365].includes(dayCountBasis)) fail("INVALID_DAY_COUNT_BASIS", "dayCountBasis must be 360 or 365.");
  if (quoteToAccountRate === undefined) fail("MISSING_FX_RATE", "quoteToAccountRate must be supplied explicitly; market conversion rates are never assumed.");
  const account = currency(accountCurrency);
  const conversion = positive(quoteToAccountRate, "quoteToAccountRate");
  const baseUnits = lotCount.multiply(contract);
  const quoteNotional = baseUnits.multiply(marketPrice);
  const annualFinancing = quoteNotional.multiply(rate).divide("100", precision + 6).value;
  const financingQuote = annualFinancing.multiply(String(rolloverDays)).divide(String(dayCountBasis), precision + 4).value;
  const financingAccount = financingQuote.multiply(conversion).divide("1", precision);
  return Object.freeze({
    ok: true, pair: instrument.symbol, baseCurrency: instrument.baseCurrency, quoteCurrency: instrument.quoteCurrency,
    positionDirection, lots: lotCount.toString(), contractSize: contract.toString(), baseUnits: baseUnits.toString(),
    price: marketPrice.toString(), quoteNotional: quoteNotional.toString(),
    annualFinancingRatePercent: rate.toString(), rolloverDays, dayCountBasis,
    financingAmountQuote: financingQuote.toString(), accountCurrency: account,
    quoteToAccountRate: conversion.toString(), financingAmountAccount: financingAccount.value.toString(),
    cashFlowType: financingQuote.compare("0") > 0 ? "debit" : financingQuote.compare("0") < 0 ? "credit" : "zero",
    exact: financingAccount.exact, precision,
    rateConvention: "signed annual percentage applied to quote-currency notional; positive is debit, negative is credit",
    trace: Object.freeze(["validate-pair-contract-price-and-direction", "validate-explicit-financing-rate-and-rollover-basis", "calculate-quote-notional", "annualize-signed-financing-rate", "apply-rollover-days-and-day-count-basis", "convert-quote-currency-result-to-account-currency"])
  });
}
