import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const validateFields = (value, fields, label) => {
  if (!plain(value)) fail("INVALID_FX_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!fields.includes(key)) fail("UNEXPECTED_FX_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const decimal = (value, field) => {
  try { return Decimal.from(value); }
  catch (error) { throw error; }
};
const positive = (value, field) => {
  const result = decimal(value, field);
  if (result.compare("0") <= 0) fail("INVALID_FX_VALUE", field + " must be greater than zero.");
  return result;
};
const nonNegative = (value, field) => {
  const result = decimal(value, field);
  if (result.compare("0") < 0) fail("INVALID_FX_VALUE", field + " cannot be negative.");
  return result;
};
const precisionCheck = precision => {
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 26.");
};
const currency = (value, field) => {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) fail("INVALID_CURRENCY_CODE", field + " must be a three-letter uppercase currency code.");
  return value;
};
const pair = value => {
  if (typeof value !== "string") fail("INVALID_FX_PAIR", "pair must be a six-letter pair such as EURUSD.");
  const normalized = value.replace("/", "");
  if (!/^[A-Z]{6}$/.test(normalized)) fail("INVALID_FX_PAIR", "pair must contain two three-letter uppercase currency codes.");
  return Object.freeze({ symbol: normalized, baseCurrency: normalized.slice(0, 3), quoteCurrency: normalized.slice(3, 6) });
};

/** Convert an amount using an explicitly supplied target-currency units per source-currency unit rate. */
export function convertCurrencyAmount({ amount, rate, fromCurrency, toCurrency, precision = 8 } = {}) {
  validateFields(arguments[0] ?? {}, ["amount", "rate", "fromCurrency", "toCurrency", "precision"], "conversion");
  precisionCheck(precision);
  const from = currency(fromCurrency, "fromCurrency");
  const to = currency(toCurrency, "toCurrency");
  const sourceAmount = decimal(amount, "amount");
  const conversionRate = positive(rate, "rate");
  const converted = sourceAmount.multiply(conversionRate);
  const rounded = converted.divide("1", precision);
  return Object.freeze({
    ok: true, fromCurrency: from, toCurrency: to, amount: sourceAmount.toString(),
    rate: conversionRate.toString(), convertedAmount: rounded.value.toString(),
    exact: rounded.exact, precision,
    rateConvention: "toCurrency units per one fromCurrency unit",
    trace: Object.freeze(["validate-currencies-and-rate", "multiply-source-amount-by-explicit-rate", "apply-output-precision"])
  });
}

/** Calculate FX pip value in quote currency and convert it using a mandatory explicit account-currency rate. */
export function calculateFxPipValue({ pair: pairInput, lots, contractSize = "100000", pipSize, quoteToAccountRate, accountCurrency, precision = 8 } = {}) {
  validateFields(arguments[0] ?? {}, ["pair", "lots", "contractSize", "pipSize", "quoteToAccountRate", "accountCurrency", "precision"], "pip value");
  precisionCheck(precision);
  const instrument = pair(pairInput);
  const lotCount = positive(lots, "lots");
  const contract = positive(contractSize, "contractSize");
  const pip = positive(pipSize, "pipSize");
  if (quoteToAccountRate === undefined) fail("MISSING_FX_RATE", "quoteToAccountRate must be supplied explicitly; market conversion rates are never assumed.");
  const account = currency(accountCurrency, "accountCurrency");
  const conversion = positive(quoteToAccountRate, "quoteToAccountRate");
  const pipValueQuote = lotCount.multiply(contract).multiply(pip);
  const pipValueAccount = pipValueQuote.multiply(conversion).divide("1", precision);
  return Object.freeze({
    ok: true, pair: instrument.symbol, baseCurrency: instrument.baseCurrency, quoteCurrency: instrument.quoteCurrency,
    lots: lotCount.toString(), contractSize: contract.toString(), pipSize: pip.toString(),
    pipValueQuote: pipValueQuote.toString(),
    accountCurrency: account, quoteToAccountRate: conversion.toString(), pipValueAccount: pipValueAccount.value.toString(),
    precision,
    trace: Object.freeze(["validate-pair-and-contract-specification", "calculate-base-units", "multiply-by-pip-size", "convert-quote-currency-to-account-currency"])
  });
}

/** Calculate FX notional exposure and initial margin using an explicit account-currency conversion rate. */
export function calculateFxMarginRequirement({ pair: pairInput, lots, contractSize = "100000", price, leverage, quoteToAccountRate, accountCurrency, precision = 8 } = {}) {
  validateFields(arguments[0] ?? {}, ["pair", "lots", "contractSize", "price", "leverage", "quoteToAccountRate", "accountCurrency", "precision"], "margin");
  precisionCheck(precision);
  const instrument = pair(pairInput);
  const lotCount = positive(lots, "lots");
  const contract = positive(contractSize, "contractSize");
  const marketPrice = positive(price, "price");
  const leverageValue = positive(leverage, "leverage");
  if (leverageValue.compare("1000") > 0) fail("FX_LEVERAGE_LIMIT", "Leverage exceeds the calculation safety limit of 1000:1.");
  if (quoteToAccountRate === undefined) fail("MISSING_FX_RATE", "quoteToAccountRate must be supplied explicitly; market conversion rates are never assumed.");
  const account = currency(accountCurrency, "accountCurrency");
  const conversion = positive(quoteToAccountRate, "quoteToAccountRate");
  const baseUnits = lotCount.multiply(contract);
  const quoteNotional = baseUnits.multiply(marketPrice);
  const marginQuote = quoteNotional.divide(leverageValue, precision + 4).value;
  const marginAccount = marginQuote.multiply(conversion).divide("1", precision);
  const accountNotional = quoteNotional.multiply(conversion).divide("1", precision);
  return Object.freeze({
    ok: true, pair: instrument.symbol, baseCurrency: instrument.baseCurrency, quoteCurrency: instrument.quoteCurrency,
    lots: lotCount.toString(), contractSize: contract.toString(), baseUnits: baseUnits.toString(),
    price: marketPrice.toString(), quoteNotional: quoteNotional.toString(),
    accountCurrency: account, quoteToAccountRate: conversion.toString(), accountNotional: accountNotional.value.toString(),
    leverage: leverageValue.toString(), marginQuote: marginQuote.toString(),
    marginRequiredAccount: marginAccount.value.toString(), precision,
    trace: Object.freeze(["validate-pair-contract-price-and-leverage", "calculate-base-units", "calculate-quote-notional", "divide-notional-by-leverage", "convert-margin-to-account-currency"])
  });
}

/** Estimate spread and round-turn commission costs using an explicit account-currency conversion rate; commission is per lot. */
export function calculateFxTradingCost({ pair: pairInput, lots, contractSize = "100000", spreadPips, pipSize, quoteToAccountRate, accountCurrency, roundTurnCommissionPerLotAccount = "0", precision = 8 } = {}) {
  validateFields(arguments[0] ?? {}, ["pair", "lots", "contractSize", "spreadPips", "pipSize", "quoteToAccountRate", "accountCurrency", "roundTurnCommissionPerLotAccount", "precision"], "trading cost");
  precisionCheck(precision);
  const instrument = pair(pairInput);
  const lotCount = positive(lots, "lots");
  const contract = positive(contractSize, "contractSize");
  const spread = nonNegative(spreadPips, "spreadPips");
  const pip = positive(pipSize, "pipSize");
  if (quoteToAccountRate === undefined) fail("MISSING_FX_RATE", "quoteToAccountRate must be supplied explicitly; market conversion rates are never assumed.");
  const account = currency(accountCurrency, "accountCurrency");
  const conversion = positive(quoteToAccountRate, "quoteToAccountRate");
  const commissionPerLot = nonNegative(roundTurnCommissionPerLotAccount, "roundTurnCommissionPerLotAccount");
  const spreadCostQuote = spread.multiply(pip).multiply(lotCount).multiply(contract);
  const spreadCostAccount = spreadCostQuote.multiply(conversion);
  const commissionAccount = commissionPerLot.multiply(lotCount);
  const total = spreadCostAccount.add(commissionAccount).divide("1", precision);
  return Object.freeze({
    ok: true, pair: instrument.symbol, quoteCurrency: instrument.quoteCurrency,
    lots: lotCount.toString(), spreadPips: spread.toString(), pipSize: pip.toString(),
    spreadCostQuote: spreadCostQuote.toString(), accountCurrency: account, quoteToAccountRate: conversion.toString(),
    spreadCostAccount: spreadCostAccount.toString(),
    roundTurnCommissionPerLotAccount: commissionPerLot.toString(),
    commissionAccount: commissionAccount.toString(), totalRoundTurnCostAccount: total.value.toString(),
    commissionConvention: "round-turn per lot, denominated in account currency",
    precision,
    trace: Object.freeze(["validate-spread-and-cost-inputs", "calculate-spread-cost-in-quote-currency", "convert-spread-cost-to-account-currency", "add-round-turn-commission"])
  });
}
