import { Decimal, MathFoundationError } from "./decimal.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const abs = value => value.compare("0") < 0 ? new Decimal(-value.coefficient, value.scale) : value;
const boundedDecimal = (value, field) => {
  const parsed = Decimal.from(value);
  if (parsed.scale > 12) fail("PORTFOLIO_RISK_PRECISION", field + " supports at most 12 decimal places.");
  return parsed;
};

/** Historical, weighted portfolio risk from aligned per-position simple returns.
 * Weights are signed fractions of portfolio equity; returns are decimal fractions.
 * VaR/ES use an empirical left-tail nearest-rank quantile, not a forecast.
 */
export function calculatePortfolioRisk(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_PORTFOLIO_RISK_INPUT",
    unexpectedCode: "UNEXPECTED_PORTFOLIO_RISK_FIELD",
    allowedFields: ["positions", "confidenceLevel", "precision"],
    label: "Portfolio-risk input"
  });
  const { positions, confidenceLevel = "0.95", precision = 6 } = input;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  const confidence = boundedDecimal(confidenceLevel, "confidenceLevel");
  if (confidence.compare("0.5") <= 0 || confidence.compare("0.999") >= 0) fail("INVALID_CONFIDENCE_LEVEL", "confidenceLevel must be greater than 0.5 and less than 0.999.");
  if (!Array.isArray(positions) || positions.length < 2 || positions.length > 50) fail("INVALID_PORTFOLIO_POSITIONS", "Provide 2 to 50 portfolio positions.");
  assertDenseDataArray(positions, { invalidCode: "INVALID_PORTFOLIO_POSITIONS", label: "Portfolio positions", maxLength: 50 });

  const ids = new Set();
  let observationCount = null;
  let grossExposure = Decimal.from("0");
  let netExposure = Decimal.from("0");
  const normalized = [];
  for (let i = 0; i < positions.length; i += 1) {
    if (!Object.hasOwn(positions, i)) fail("INVALID_PORTFOLIO_POSITIONS", "Positions cannot be sparse.");
    const row = positions[i];
    assertPlainDataObject(row, {
      invalidCode: "INVALID_PORTFOLIO_POSITION",
      unexpectedCode: "UNEXPECTED_PORTFOLIO_POSITION_FIELD",
      allowedFields: ["id", "weight", "returns"],
      label: "Portfolio position"
    });
    if (typeof row.id !== "string" || row.id.length < 1 || row.id.length > 64 || !/^[A-Za-z0-9._-]+$/.test(row.id)) fail("INVALID_PORTFOLIO_POSITION_ID", "Position id must be 1–64 safe characters.");
    if (ids.has(row.id)) fail("DUPLICATE_PORTFOLIO_POSITION", "Position ids must be unique.");
    ids.add(row.id);
    const weight = boundedDecimal(row.weight, "weight");
    if (weight.compare("0") === 0) fail("INVALID_PORTFOLIO_WEIGHT", "Position weights cannot be zero.");
    if (!Array.isArray(row.returns) || row.returns.length < 3 || row.returns.length > 1000) fail("INVALID_PORTFOLIO_RETURNS", "Each position needs 3 to 1000 return observations.");
    assertDenseDataArray(row.returns, { invalidCode: "INVALID_PORTFOLIO_RETURNS", label: "Portfolio return observations", maxLength: 1000 });
    if (observationCount !== null && row.returns.length !== observationCount) fail("MISALIGNED_PORTFOLIO_RETURNS", "All position returns must be aligned and have equal observation counts.");
    observationCount = row.returns.length;
    const values = [];
    for (let j = 0; j < row.returns.length; j += 1) {
      if (!Object.hasOwn(row.returns, j)) fail("INVALID_PORTFOLIO_RETURNS", "Return arrays cannot be sparse.");
      const value = boundedDecimal(row.returns[j], "return");
      if (value.compare("-1") <= 0) fail("INVALID_PORTFOLIO_RETURN", "A simple return must be greater than -1.");
      values.push(value);
    }
    grossExposure = grossExposure.add(abs(weight));
    netExposure = netExposure.add(weight);
    normalized.push({ id: row.id, weight, returns: values });
  }
  if (grossExposure.compare("0") <= 0) fail("INVALID_PORTFOLIO_EXPOSURE", "Gross exposure must be positive.");

  const portfolioReturns = [];
  for (let i = 0; i < observationCount; i += 1) {
    let total = Decimal.from("0");
    for (const position of normalized) total = total.add(position.weight.multiply(position.returns[i]));
    portfolioReturns.push(total.divide("1", precision + 4).value);
  }
  const ordered = [...portfolioReturns].sort((a, b) => a.compare(b));
  const confidenceScale = 10n ** BigInt(confidence.scale);
  const tailIndexBig = ((confidenceScale - confidence.coefficient) * BigInt(ordered.length)) / confidenceScale;
  const tailIndex = Number(tailIndexBig < 0n ? 0n : tailIndexBig >= BigInt(ordered.length) ? BigInt(ordered.length - 1) : tailIndexBig);
  const quantileReturn = ordered[tailIndex];
  const tail = ordered.filter(value => value.compare(quantileReturn) <= 0);
  let tailSum = Decimal.from("0");
  for (const value of tail) tailSum = tailSum.add(value);
  const tailMean = tailSum.divide(String(tail.length), precision + 4).value;
  const varLoss = abs(quantileReturn).compare("0") === 0 || quantileReturn.compare("0") > 0 ? Decimal.from("0") : abs(quantileReturn);
  const esLoss = tailMean.compare("0") >= 0 ? Decimal.from("0") : abs(tailMean);

  let wealth = Decimal.from("1");
  let peak = wealth;
  let maxDrawdown = Decimal.from("0");
  for (const value of portfolioReturns) {
    wealth = wealth.multiply(Decimal.from("1").add(value)).divide("1", precision + 4).value;
    if (wealth.compare(peak) > 0) peak = wealth;
    const drawdown = peak.subtract(wealth).divide(peak, precision + 4).value;
    if (drawdown.compare(maxDrawdown) > 0) maxDrawdown = drawdown;
  }
  let best = portfolioReturns[0];
  let worst = portfolioReturns[0];
  for (const value of portfolioReturns) {
    if (value.compare(best) > 0) best = value;
    if (value.compare(worst) < 0) worst = value;
  }
  const concentration = normalized.reduce((sum, position) => {
    const share = abs(position.weight).divide(grossExposure, precision).value;
    return sum.add(share.multiply(share));
  }, Decimal.from("0"));
  const round = value => value.divide("1", precision).value.toString();
  return Object.freeze({
    ok: true,
    method: "weighted-historical-portfolio-returns",
    confidenceLevel: confidence.toString(),
    precision,
    positionCount: normalized.length,
    observationCount,
    grossExposure: grossExposure.toString(),
    netExposure: netExposure.toString(),
    historicalVaR: round(varLoss),
    historicalExpectedShortfall: round(esLoss),
    maxDrawdown: round(maxDrawdown),
    bestPeriodReturn: round(best),
    worstPeriodReturn: round(worst),
    concentrationHHI: round(concentration),
    portfolioReturns: Object.freeze(portfolioReturns.map(round)),
    interpretation: "Historical sample risk only. VaR and expected shortfall use an empirical left-tail quantile; they are not forecasts or maximum-loss limits. Results depend on supplied weights, return alignment and sample window. Excludes fees, slippage, financing, liquidity gaps and changing exposures.",
    trace: Object.freeze(["validate-position-weights-and-aligned-returns", "aggregate-weighted-portfolio-returns", "estimate-empirical-left-tail-var-and-expected-shortfall", "compound-wealth-and-measure-drawdown", "calculate-gross-net-exposure-and-concentration"])
  });
}
