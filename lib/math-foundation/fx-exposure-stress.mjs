import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, code, label) => {
  if (!plain(value)) fail(code, label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_STRESS_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const decimal = (value, field, code = "INVALID_FX_STRESS_VALUE") => {
  let parsed;
  try { parsed = Decimal.from(value); }
  catch { fail(code, field + " must be a valid decimal string or safe integer."); }
  return parsed;
};
const currency = (value, field) => {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) fail("INVALID_FX_STRESS_CURRENCY", field + " must be a three-letter uppercase currency code.");
  return value;
};
const safeId = value => typeof value === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(value);
const abs = value => value.compare("0") < 0 ? new Decimal(-value.coefficient, value.scale) : value;
const rounded = (value, precision) => value.divide("1", precision).value.toString();

/**
 * Apply explicit percentage shocks to signed foreign-currency exposures already
 * valued in account currency. Positive exposure is long that currency; positive
 * shock means that currency appreciates against the account currency.
 * This is a first-order scenario diagnostic, not a full revaluation model.
 */
export function analyzeFxExposureStress(input = {}) {
  fields(input, ["accountCurrency", "startingEquityAccount", "exposures", "scenarios", "maxLossPercent", "precision"], "INVALID_FX_STRESS_INPUT", "input");
  const accountCurrency = currency(input.accountCurrency, "accountCurrency");
  const startingEquity = decimal(input.startingEquityAccount, "startingEquityAccount");
  if (startingEquity.compare("0") <= 0) fail("INVALID_FX_STRESS_EQUITY", "startingEquityAccount must be greater than zero.");
  if (startingEquity.scale > 12) fail("FX_STRESS_PRECISION", "startingEquityAccount supports at most 12 decimal places.");
  const precision = input.precision ?? 2;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  const maxLossPercent = decimal(input.maxLossPercent ?? "100", "maxLossPercent");
  if (maxLossPercent.compare("0") < 0 || maxLossPercent.compare("100") > 0 || maxLossPercent.scale > 4) {
    fail("INVALID_FX_STRESS_LIMIT", "maxLossPercent must be from 0 to 100 with at most 4 decimal places.");
  }

  const exposures = input.exposures;
  if (!Array.isArray(exposures) || exposures.length < 1 || exposures.length > 50) fail("INVALID_FX_STRESS_EXPOSURES", "Provide 1 to 50 currency exposures.");
  const exposureCurrencies = new Set();
  const normalizedExposures = [];
  for (let index = 0; index < exposures.length; index += 1) {
    if (!Object.hasOwn(exposures, index)) fail("INVALID_FX_STRESS_EXPOSURES", "exposures cannot contain sparse entries.");
    const exposure = exposures[index];
    fields(exposure, ["currency", "exposureAccount"], "INVALID_FX_STRESS_EXPOSURE", "exposure");
    const code = currency(exposure.currency, "exposure.currency");
    if (code === accountCurrency) fail("ACCOUNT_CURRENCY_EXPOSURE", "Do not include the account currency as a foreign-currency exposure.");
    if (exposureCurrencies.has(code)) fail("DUPLICATE_FX_STRESS_CURRENCY", "Each foreign currency must appear exactly once in exposures.");
    exposureCurrencies.add(code);
    const amount = decimal(exposure.exposureAccount, "exposureAccount");
    if (amount.compare("0") === 0) fail("INVALID_FX_STRESS_EXPOSURE", "exposureAccount cannot be zero.");
    if (amount.scale > 12) fail("FX_STRESS_PRECISION", "exposureAccount supports at most 12 decimal places.");
    normalizedExposures.push({ currency: code, exposureAccount: amount });
  }

  const scenarios = input.scenarios;
  if (!Array.isArray(scenarios) || scenarios.length < 1 || scenarios.length > 100) fail("INVALID_FX_STRESS_SCENARIOS", "Provide 1 to 100 stress scenarios.");
  const scenarioIds = new Set();
  const results = [];
  let worstResult = null;
  let worstNetPnl = null;
  let breachedScenarioCount = 0;
  for (let index = 0; index < scenarios.length; index += 1) {
    if (!Object.hasOwn(scenarios, index)) fail("INVALID_FX_STRESS_SCENARIOS", "scenarios cannot contain sparse entries.");
    const scenario = scenarios[index];
    fields(scenario, ["id", "shocks"], "INVALID_FX_STRESS_SCENARIO", "scenario");
    if (!safeId(scenario.id) || scenarioIds.has(scenario.id)) fail("INVALID_FX_STRESS_SCENARIO_ID", "Each scenario id must be unique and contain 1 to 64 safe characters.");
    scenarioIds.add(scenario.id);
    if (!Array.isArray(scenario.shocks) || scenario.shocks.length < 1 || scenario.shocks.length > 50) {
      fail("INVALID_FX_STRESS_SHOCKS", "Each scenario must provide a bounded shock array.");
    }
    const shockByCurrency = new Map();
    for (let shockIndex = 0; shockIndex < scenario.shocks.length; shockIndex += 1) {
      if (!Object.hasOwn(scenario.shocks, shockIndex)) fail("INVALID_FX_STRESS_SHOCKS", "Shock arrays cannot contain sparse entries.");
      const shock = scenario.shocks[shockIndex];
      fields(shock, ["currency", "shockPercent"], "INVALID_FX_STRESS_SHOCK", "shock");
      const code = currency(shock.currency, "shock.currency");
      if (!exposureCurrencies.has(code)) fail("UNKNOWN_FX_STRESS_CURRENCY", "Scenario shock currency " + code + " has no matching exposure.");
      if (shockByCurrency.has(code)) fail("DUPLICATE_FX_STRESS_SHOCK", "Each scenario must contain exactly one shock per exposed currency.");
      const shockPercent = decimal(shock.shockPercent, "shockPercent");
      if (shockPercent.compare("-100") <= 0 || shockPercent.compare("1000") > 0 || shockPercent.scale > 6) {
        fail("INVALID_FX_STRESS_SHOCK_VALUE", "shockPercent must be greater than -100 and at most 1000, with at most 6 decimal places.");
      }
      shockByCurrency.set(code, shockPercent);
    }
    if (shockByCurrency.size !== normalizedExposures.length) {
      fail("INVALID_FX_STRESS_SHOCKS", "Each scenario must provide exactly one shock for every exposed currency.");
    }

    let netPnl = Decimal.from("0");
    let grossLoss = Decimal.from("0");
    let grossGain = Decimal.from("0");
    const currencyResults = [];
    for (const exposure of normalizedExposures) {
      const shockPercent = shockByCurrency.get(exposure.currency);
      const pnl = exposure.exposureAccount.multiply(shockPercent).divide("100", 20).value;
      netPnl = netPnl.add(pnl);
      if (pnl.compare("0") < 0) grossLoss = grossLoss.add(abs(pnl));
      else if (pnl.compare("0") > 0) grossGain = grossGain.add(pnl);
      currencyResults.push(Object.freeze({
        currency: exposure.currency,
        exposureAccount: exposure.exposureAccount.toString(),
        shockPercent: shockPercent.toString(),
        pnlAccount: rounded(pnl, precision)
      }));
    }
    const loss = netPnl.compare("0") < 0 ? abs(netPnl) : Decimal.from("0");
    const lossPercent = loss.multiply("100").divide(startingEquity, 20).value;
    const stressedEquity = startingEquity.add(netPnl);
    const riskLimitBreached = loss.multiply("100").compare(startingEquity.multiply(maxLossPercent)) > 0;
    const result = Object.freeze({
      id: scenario.id,
      netPnlAccount: rounded(netPnl, precision),
      grossLossAccount: rounded(grossLoss, precision),
      grossGainAccount: rounded(grossGain, precision),
      stressLossAccount: rounded(loss, precision),
      lossPercentOfStartingEquity: rounded(lossPercent, precision),
      stressedEquityAccount: rounded(stressedEquity, precision),
      equityImpaired: stressedEquity.compare("0") <= 0,
      riskLimitBreached,
      currencies: Object.freeze(currencyResults)
    });
    results.push(result);
    if (worstNetPnl === null || netPnl.compare(worstNetPnl) < 0) {
      worstResult = result;
      worstNetPnl = netPnl;
    }
    if (riskLimitBreached) breachedScenarioCount += 1;
  }
  return Object.freeze({
    ok: true,
    method: "account-currency-valued-linear-fx-exposure-shock",
    accountCurrency,
    startingEquityAccount: startingEquity.toString(),
    maxLossPercent: maxLossPercent.toString(),
    precision,
    exposureCurrencyCount: normalizedExposures.length,
    scenarioCount: results.length,
    worstScenarioId: worstResult.id,
    worstScenarioLossAccount: worstResult.stressLossAccount,
    worstScenarioLossPercent: worstResult.lossPercentOfStartingEquity,
    breachedScenarioCount,
    scenarios: Object.freeze(results),
    methodology: Object.freeze({
      exposure: "Signed exposure amounts are already valued in account currency; positive is long the foreign currency and negative is short.",
      shock: "Positive shockPercent means the foreign currency appreciates against the account currency; P&L is exposureAccount multiplied by shockPercent divided by 100.",
      limitations: "First-order linear shock only. Does not reprice individual FX pairs, options, cross-gamma, volatility, basis, liquidity, financing, margin close-out or correlations inferred from market data. Scenario shocks are caller-supplied and must be internally coherent."
    }),
    trace: Object.freeze(["validate-account-currency-and-equity", "validate-unique-foreign-currency-exposures", "validate-complete-scenario-shock-matrices", "apply-signed-linear-currency-shocks", "aggregate-scenario-pnl-and-equity-impact", "identify-worst-case-and-risk-limit-breaches"])
  });
}
