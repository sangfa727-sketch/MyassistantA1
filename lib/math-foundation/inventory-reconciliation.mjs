import { Decimal, MathFoundationError } from "./decimal.mjs";
import { calculateInventoryCosting } from "./inventory-costing.mjs";
import { calculateInventoryMovement } from "./inventory.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function validateLayers(value, field) {
  if (!Array.isArray(value)) fail("INVALID_RECONCILIATION_LAYERS", field + " must be an array.");
  if (value.length > 10000) fail("RECONCILIATION_LAYER_LIMIT", field + " cannot exceed 10000 layers.");
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) fail("SPARSE_RECONCILIATION_LAYERS", field + " cannot contain empty entries.");
  }
  return value.map((layer, index) => {
    if (!plain(layer)) fail("INVALID_RECONCILIATION_LAYER", field + "[" + index + "] must be a plain object.");
    for (const key of Object.keys(layer)) {
      if (!["id", "quantity", "unitCost"].includes(key)) fail("UNEXPECTED_RECONCILIATION_LAYER_FIELD", "Unexpected layer field: " + key + ".");
    }
    if (typeof layer.id !== "string" || !layer.id.trim()) fail("INVALID_RECONCILIATION_LAYER_ID", "Every layer requires a non-empty id.");
    const quantity = Decimal.from(layer.quantity);
    const unitCost = Decimal.from(layer.unitCost);
    if (quantity.compare("0") <= 0) fail("INVALID_RECONCILIATION_LAYER_QUANTITY", "Layer quantity must be greater than zero.");
    if (unitCost.compare("0") < 0) fail("NEGATIVE_RECONCILIATION_UNIT_COST", "Layer unitCost cannot be negative.");
    return { id: layer.id, quantity, unitCost };
  });
}
const sum = values => values.reduce((total, value) => total.add(value), Decimal.from("0"));
const valueOf = layers => sum(layers.map(layer => layer.quantity.multiply(layer.unitCost)));

/**
 * Reconciles supplied opening and purchase cost layers against sales issues.
 * This is a deterministic calculation only: it does not mutate stock or post journals.
 * Returns and adjustments are intentionally excluded until their cost-basis policy is explicit.
 */
export function calculateInventoryReconciliation(input = {}) {
  if (!plain(input)) fail("INVALID_RECONCILIATION_INPUT", "Reconciliation input must be a plain object.");
  const allowed = ["method", "openingLayers", "receiptLayers", "soldQuantity", "currencyScale", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_RECONCILIATION_FIELD", "Unexpected reconciliation field: " + key + ".");
  if (!Object.hasOwn(input, "method") || !Object.hasOwn(input, "soldQuantity")) fail("MISSING_RECONCILIATION_FIELD", "method and soldQuantity are required.");
  const openingLayers = validateLayers(input.openingLayers, "openingLayers");
  const receiptLayers = validateLayers(input.receiptLayers, "receiptLayers");
  if (openingLayers.length + receiptLayers.length === 0) fail("EMPTY_RECONCILIATION_LAYERS", "At least one opening or receipt layer is required.");
  const ids = new Set();
  for (const layer of [...openingLayers, ...receiptLayers]) {
    if (ids.has(layer.id)) fail("DUPLICATE_RECONCILIATION_LAYER_ID", "Layer IDs must be unique across opening and receipt layers.");
    ids.add(layer.id);
  }
  const openingQuantity = sum(openingLayers.map(layer => layer.quantity));
  const receivedQuantity = sum(receiptLayers.map(layer => layer.quantity));
  const layers = [...openingLayers, ...receiptLayers].map(layer => ({
    id: layer.id, quantity: layer.quantity.toString(), unitCost: layer.unitCost.toString()
  }));
  const costing = calculateInventoryCosting({
    method: input.method,
    layers,
    issueQuantity: input.soldQuantity,
    currencyScale: input.currencyScale,
    precision: input.precision
  });
  const movement = calculateInventoryMovement({
    openingQuantity: openingQuantity.toString(),
    receivedQuantity: receivedQuantity.toString(),
    soldQuantity: costing.issueQuantity
  });
  if (Decimal.from(movement.closingQuantity).compare(costing.remainingQuantity) !== 0) {
    fail("INVENTORY_QUANTITY_RECONCILIATION_FAILED", "Stock movement closing quantity does not match costing remaining quantity.");
  }
  const openingValue = valueOf(openingLayers);
  const receiptValue = valueOf(receiptLayers);
  const totalCostValue = openingValue.add(receiptValue);
  const unroundedCogs = Decimal.from(costing.unroundedIssueCost);
  const unroundedClosingValue = Decimal.from(costing.unroundedRemainingInventoryValue);
  const variance = totalCostValue.subtract(unroundedCogs).subtract(unroundedClosingValue);
  if (variance.compare(costing.unroundedCostingRoundingVariance) !== 0) {
    fail("INVENTORY_VALUE_RECONCILIATION_FAILED", "Opening plus receipt value does not reconcile to COGS plus closing inventory value.");
  }
  return Object.freeze({
    ok: true,
    method: costing.method,
    openingQuantity: openingQuantity.toString(),
    receivedQuantity: receivedQuantity.toString(),
    soldQuantity: costing.issueQuantity,
    closingQuantity: movement.closingQuantity,
    openingInventoryValue: openingValue.toString(),
    receivedInventoryValue: receiptValue.toString(),
    totalAvailableInventoryValue: totalCostValue.toString(),
    costOfGoodsSold: costing.issueCost,
    unroundedCostOfGoodsSold: costing.unroundedIssueCost,
    closingInventoryValue: costing.remainingInventoryValue,
    unroundedClosingInventoryValue: costing.unroundedRemainingInventoryValue,
    unroundedCostingRoundingVariance: variance.toString(),
    quantityReconciled: true,
    valueReconciled: true,
    currencyScale: costing.currencyScale,
    precision: costing.precision,
    roundingMode: costing.roundingMode,
    trace: Object.freeze(["validate-opening-and-purchase-cost-layers", "reconcile-layer-quantities", "calculate-stock-movement", "calculate-cogs-and-closing-inventory-by-cost-method", "verify-quantity-and-value-conservation"])
  });
}
