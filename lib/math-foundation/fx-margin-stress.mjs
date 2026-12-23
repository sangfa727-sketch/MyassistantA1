import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_FX_MARGIN_STRESS_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_FX_MARGIN_STRESS_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const dec = value => Decimal.from(value);
const positive = (value, label) => {
  const n = dec(value);
  if (n.compare("0") <= 0) fail("INVALID_FX_MARGIN_STRESS_VALUE", label + " must be greater than zero.");
  return n;
};
const nonNegative = (value, label) => {
  const n = dec(value);
  if (n.compare("0") < 0) fail("INVALID_FX_MARGIN_STRESS_VALUE", label + " cannot be negative.");
  return n;
};
const id = (value, label) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(value)) fail("INVALID_FX_MARGIN_STRESS_ID", label + " must be a 1–64 character identifier.");
  return value;
};
const rounded = (value, precision) => value.divide("1", precision).value.toString();
const compareProducts = (a, b, c, d) => {
  const left = a.coefficient * b.coefficient;
  const right = c.coefficient * d.coefficient;
  const leftScale = a.scale + b.scale;
  const rightScale = c.scale + d.scale;
  const scale = Math.max(leftScale, rightScale);
  const normalizedLeft = left * (10n ** BigInt(scale - leftScale));
  const normalizedRight = right * (10n ** BigInt(scale - rightScale));
  return normalizedLeft < normalizedRight ? -1 : normalizedLeft > normalizedRight ? 1 : 0;
};

/**
 * Stress-test account equity and margin level using caller-supplied losses per open position.
 * Used margin is held constant: broker-specific dynamic margin, hedged-margin rules and liquidation
 * sequencing are deliberately outside this deterministic diagnostic.
 */
export function analyzeFxMarginStress(input = {}) {
  fields(input, ["accountCurrency", "equity", "positions", "scenarios", "stopOutLevelPercent", "marginCallLevelPercent", "precision"], "FX margin stress input");
  const { accountCurrency, equity, positions, scenarios, stopOutLevelPercent, marginCallLevelPercent, precision = 8 } = input;
  if (typeof accountCurrency !== "string" || !/^[A-Z]{3}$/.test(accountCurrency)) fail("INVALID_FX_MARGIN_STRESS_CURRENCY", "accountCurrency must be a three-letter uppercase currency code.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 26.");
  const startingEquity = positive(equity, "equity");
  const stopOut = nonNegative(stopOutLevelPercent, "stopOutLevelPercent");
  const marginCall = marginCallLevelPercent === undefined ? null : nonNegative(marginCallLevelPercent, "marginCallLevelPercent");
  if (marginCall && marginCall.compare(stopOut) < 0) fail("INVALID_FX_MARGIN_STRESS_THRESHOLD", "marginCallLevelPercent cannot be below stopOutLevelPercent.");
  if (!Array.isArray(positions) || positions.length < 1 || positions.length > 100) fail("INVALID_FX_MARGIN_STRESS_POSITIONS", "positions must contain 1 to 100 entries.");
  if (!Array.isArray(scenarios) || scenarios.length < 1 || scenarios.length > 100) fail("INVALID_FX_MARGIN_STRESS_SCENARIOS", "scenarios must contain 1 to 100 entries.");
  const dense = (array, label) => {
    for (let i = 0; i < array.length; i += 1) if (!Object.hasOwn(array, i)) fail("SPARSE_FX_MARGIN_STRESS_ARRAY", label + " cannot contain missing entries.");
  };
  dense(positions, "positions");
  dense(scenarios, "scenarios");

  const positionMap = new Map();
  let usedMargin = dec("0");
  for (const position of positions) {
    fields(position, ["id", "marginRequiredAccount"], "position");
    const key = id(position.id, "position.id");
    if (positionMap.has(key)) fail("DUPLICATE_FX_MARGIN_STRESS_ID", "Position IDs must be unique.");
    const margin = positive(position.marginRequiredAccount, "marginRequiredAccount");
    positionMap.set(key, margin);
    usedMargin = usedMargin.add(margin);
  }
  const uniqueScenarios = new Set();
  const results = scenarios.map(scenario => {
    fields(scenario, ["id", "positionLosses"], "scenario");
    const scenarioId = id(scenario.id, "scenario.id");
    if (uniqueScenarios.has(scenarioId)) fail("DUPLICATE_FX_MARGIN_STRESS_ID", "Scenario IDs must be unique.");
    uniqueScenarios.add(scenarioId);
    if (!Array.isArray(scenario.positionLosses) || scenario.positionLosses.length !== positionMap.size) fail("INCOMPLETE_FX_MARGIN_STRESS_COVERAGE", "Each scenario must specify exactly one loss for every open position.");
    dense(scenario.positionLosses, "positionLosses");
    const seen = new Set();
    let totalLoss = dec("0");
    const attribution = scenario.positionLosses.map(item => {
      fields(item, ["positionId", "lossAccount"], "position loss");
      const positionId = id(item.positionId, "positionLoss.positionId");
      if (!positionMap.has(positionId)) fail("UNKNOWN_FX_MARGIN_STRESS_POSITION", "Scenario references an unknown position.");
      if (seen.has(positionId)) fail("DUPLICATE_FX_MARGIN_STRESS_ID", "A scenario cannot repeat a position.");
      seen.add(positionId);
      const loss = nonNegative(item.lossAccount, "lossAccount");
      totalLoss = totalLoss.add(loss);
      return Object.freeze({ positionId, lossAccount: loss.toString() });
    });
    const stressedEquity = startingEquity.subtract(totalLoss);
    const marginLevel = stressedEquity.compare("0") <= 0 ? dec("0") : stressedEquity.divide(usedMargin, precision).value.multiply("100");
    const marginLevelRounded = marginLevel.toString();
    const stopOutBreached = stressedEquity.compare("0") <= 0 || compareProducts(stressedEquity, dec("100"), usedMargin, stopOut) <= 0;
    const marginCallTriggered = marginCallLevelPercent !== undefined && (stressedEquity.compare("0") <= 0 || compareProducts(stressedEquity, dec("100"), usedMargin, marginCall) <= 0);
    return Object.freeze({
      id: scenarioId, totalStressLoss: rounded(totalLoss, precision),
      stressedEquity: rounded(stressedEquity, precision),
      marginLevelPercent: marginLevelRounded,
      marginCallTriggered, stopOutThresholdBreached: stopOutBreached,
      equityWipedOut: stressedEquity.compare("0") <= 0,
      positionLosses: Object.freeze(attribution),
      _rankEquity: stressedEquity
    });
  });
  const ranked = [...results].sort((a, b) => a._rankEquity.compare(b._rankEquity));
  const publicResults = results.map(({ _rankEquity, ...result }) => Object.freeze(result));
  return Object.freeze({
    ok: true, accountCurrency, startingEquity: startingEquity.toString(),
    usedMargin: usedMargin.toString(), stopOutLevelPercent: stopOut.toString(),
    marginCallLevelPercent: marginCall?.toString() ?? null, precision,
    scenarios: Object.freeze(publicResults), worstScenarioId: ranked[0].id,
    stopOutScenarioCount: publicResults.filter(item => item.stopOutThresholdBreached).length,
    marginCallScenarioCount: publicResults.filter(item => item.marginCallTriggered).length,
    methodology: "Caller-supplied account-currency losses; used margin held constant; margin level = stressed equity / used margin × 100.",
    limitations: Object.freeze(["No broker-specific dynamic margin or hedged-margin rules.", "No price-dependent margin recalculation, liquidation sequence, slippage or gap execution.", "Scenario losses are inputs, not forecasts or maximum-loss guarantees."]),
    trace: Object.freeze(["validate-account-and-thresholds", "aggregate-open-position-margin", "validate-complete-scenario-loss-coverage", "apply-account-currency-stress-losses", "calculate-stressed-margin-level", "rank-worst-equity-scenario"])
  });
}
