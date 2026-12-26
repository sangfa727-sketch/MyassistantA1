import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal, formatFixed } from "./rounding.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function validateInput(input) {
  if (!plain(input)) fail("INVALID_COSTING_INPUT", "Costing input must be a plain object.");
  for (const key of Object.keys(input)) {
    if (!["method", "layers", "issueQuantity", "currencyScale", "precision"].includes(key)) {
      fail("UNEXPECTED_COSTING_FIELD", "Unexpected costing field: " + key + ".");
    }
  }
  if (!["fifo", "weighted-average"].includes(input.method)) fail("INVALID_COSTING_METHOD", "method must be fifo or weighted-average.");
  if (!Array.isArray(input.layers) || input.layers.length === 0) fail("INVALID_COST_LAYERS", "At least one cost layer is required.");
  if (input.layers.length > 10000) fail("COST_LAYER_LIMIT", "At most 10000 cost layers are supported per calculation.");
  const currencyScale = input.currencyScale ?? 2;
  const precision = input.precision ?? 8;
  if (!Number.isInteger(currencyScale) || currencyScale < 0 || currencyScale > 6) fail("INVALID_CURRENCY_SCALE", "currencyScale must be an integer from 0 to 6.");
  if (!Number.isInteger(precision) || precision < currencyScale || precision > 26) fail("INVALID_PRECISION", "precision must be an integer at least currencyScale and at most 26.");
  return { currencyScale, precision };
}

const nonNegative = (value, field) => {
  const result = Decimal.from(value);
  if (result.compare("0") < 0) fail("NEGATIVE_COSTING_VALUE", field + " cannot be negative.");
  return result;
};

/**
 * Calculates issue cost from ordered receipt layers. FIFO consumes oldest layers;
 * weighted-average consumes at the blended average and returns one remaining layer.
 * No inventory records are mutated and no accounting or stock ledger is written.
 */
export function calculateInventoryCosting(input = {}) {
  const { currencyScale, precision } = validateInput(input);
  const seen = new Set();
  const layers = input.layers.map((layer, index) => {
    if (!plain(layer)) fail("INVALID_COST_LAYER", "Each cost layer must be a plain object.");
    for (const key of Object.keys(layer)) if (!["id", "quantity", "unitCost"].includes(key)) fail("UNEXPECTED_COST_LAYER_FIELD", "Unexpected cost layer field: " + key + ".");
    if (typeof layer.id !== "string" || !layer.id.trim() || seen.has(layer.id)) fail("INVALID_COST_LAYER_ID", "Cost layer IDs must be non-empty and unique.");
    seen.add(layer.id);
    const quantity = nonNegative(layer.quantity, "layer quantity");
    const unitCost = nonNegative(layer.unitCost, "layer unitCost");
    if (quantity.compare("0") <= 0) fail("INVALID_COST_LAYER_QUANTITY", "Cost layer quantity must be greater than zero.");
    return { id: layer.id, quantity, unitCost };
  });
  const issue = nonNegative(input.issueQuantity ?? "0", "issueQuantity");
  const totalQuantity = layers.reduce((sum, layer) => sum.add(layer.quantity), Decimal.from("0"));
  if (issue.compare(totalQuantity) > 0) fail("INSUFFICIENT_COSTED_STOCK", "Issue quantity exceeds the supplied cost-layer quantity.");
  const totalValue = layers.reduce((sum, layer) => sum.add(layer.quantity.multiply(layer.unitCost)), Decimal.from("0"));
  const average = totalValue.divide(totalQuantity, precision).value;
  let remainingLayers;
  let allocations;
  let issueCost;
  if (input.method === "fifo") {
    let remainingIssue = issue;
    allocations = [];
    remainingLayers = [];
    issueCost = Decimal.from("0");
    for (const layer of layers) {
      const consumed = remainingIssue.compare(layer.quantity) >= 0 ? layer.quantity : remainingIssue;
      const left = layer.quantity.subtract(consumed);
      if (consumed.compare("0") > 0) {
        const value = consumed.multiply(layer.unitCost);
        issueCost = issueCost.add(value);
        allocations.push(Object.freeze({ layerId: layer.id, quantity: consumed.toString(), unitCost: layer.unitCost.toString(), extendedCost: value.toString() }));
        remainingIssue = remainingIssue.subtract(consumed);
      }
      if (left.compare("0") > 0) remainingLayers.push(Object.freeze({ id: layer.id, quantity: left.toString(), unitCost: layer.unitCost.toString() }));
    }
  } else {
    issueCost = issue.multiply(average);
    const left = totalQuantity.subtract(issue);
    allocations = issue.compare("0") > 0 ? [Object.freeze({ layerId: "weighted-average", quantity: issue.toString(), unitCost: average.toString(), extendedCost: issueCost.toString() })] : [];
    remainingLayers = left.compare("0") > 0 ? [Object.freeze({ id: "weighted-average-remaining", quantity: left.toString(), unitCost: average.toString() })] : [];
  }
  const remainingQuantity = totalQuantity.subtract(issue);
  const remainingValue = input.method === "weighted-average" ? remainingQuantity.multiply(average) : totalValue.subtract(issueCost);
  const costingRoundingVariance = totalValue.subtract(issueCost).subtract(remainingValue);
  const roundedIssueCost = roundDecimal(issueCost, currencyScale, "half-away-from-zero");
  const roundedRemainingValue = roundDecimal(remainingValue, currencyScale, "half-away-from-zero");
  return Object.freeze({
    ok: true,
    method: input.method,
    totalReceivedQuantity: totalQuantity.toString(),
    totalReceivedValue: totalValue.toString(),
    weightedAverageUnitCost: average.toString(),
    issueQuantity: issue.toString(),
    issueCost: formatFixed(roundedIssueCost, currencyScale),
    unroundedIssueCost: issueCost.toString(),
    remainingQuantity: remainingQuantity.toString(),
    remainingInventoryValue: formatFixed(roundedRemainingValue, currencyScale),
    unroundedCostingRoundingVariance: costingRoundingVariance.toString(),
    unroundedRemainingInventoryValue: remainingValue.toString(),
    allocations: Object.freeze(allocations),
    remainingLayers: Object.freeze(remainingLayers),
    currencyScale,
    precision,
    roundingMode: "half-away-from-zero",
    trace: Object.freeze(["validate-costing-method-and-layers", "calculate-total-quantity-and-value", input.method === "fifo" ? "consume-oldest-cost-layers-first" : "apply-blended-weighted-average-cost", "round-final-currency-values"])
  });
}
