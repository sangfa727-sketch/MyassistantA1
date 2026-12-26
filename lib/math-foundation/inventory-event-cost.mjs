import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal, formatFixed } from "./rounding.mjs";
import { calculateInventoryCosting } from "./inventory-costing.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const nonNegative = (value, field) => { const result = Decimal.from(value); if (result.compare("0") < 0) fail("NEGATIVE_INVENTORY_EVENT_VALUE", field + " cannot be negative."); return result; };

/** Calculate a single inventory return/adjustment cost event. No stock or ledger is mutated. */
export function calculateInventoryEventCost(input = {}) {
  if (!plain(input)) fail("INVALID_INVENTORY_EVENT_INPUT", "Inventory event input must be a plain object.");
  const allowed = ["eventType", "method", "quantity", "currencyScale", "precision", "condition", "sourceRef", "sourceUnitCost", "sourceRemainingQuantity", "approvalRef", "unitCost", "layers"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_INVENTORY_EVENT_FIELD", "Unexpected inventory event field: " + key + ".");
  const eventTypes = ["customer-return", "supplier-return", "adjustment-in", "adjustment-out", "write-off"];
  if (!eventTypes.includes(input.eventType)) fail("INVALID_INVENTORY_EVENT_TYPE", "Unsupported inventory event type.");
  if (!["fifo", "weighted-average"].includes(input.method)) fail("INVALID_INVENTORY_EVENT_METHOD", "method must be fifo or weighted-average.");
  const currencyScale = input.currencyScale ?? 2;
  const precision = input.precision ?? 8;
  if (!Number.isInteger(currencyScale) || currencyScale < 0 || currencyScale > 6) fail("INVALID_CURRENCY_SCALE", "currencyScale must be an integer from 0 to 6.");
  if (!Number.isInteger(precision) || precision < currencyScale || precision > 26) fail("INVALID_PRECISION", "precision must be an integer at least currencyScale and at most 26.");
  const quantity = nonNegative(input.quantity, "quantity");
  if (quantity.compare("0") <= 0) fail("INVALID_INVENTORY_EVENT_QUANTITY", "quantity must be greater than zero.");
  const reference = (value, field) => { if (typeof value !== "string" || !value.trim()) fail("MISSING_INVENTORY_EVENT_REFERENCE", field + " is required."); return value.trim(); };
  const money = value => formatFixed(roundDecimal(value, currencyScale, "half-away-from-zero"), currencyScale);
  const base = { ok: true, eventType: input.eventType, method: input.method, quantity: quantity.toString(), currencyScale, precision, roundingMode: "half-away-from-zero" };

  if (input.eventType === "customer-return") {
    const sourceRef = reference(input.sourceRef, "sourceRef");
    if (!["restockable", "quarantined", "damaged"].includes(input.condition)) fail("INVALID_CUSTOMER_RETURN_CONDITION", "condition must be restockable, quarantined, or damaged.");
    if (input.condition !== "restockable") {
      if (Object.hasOwn(input, "sourceUnitCost")) nonNegative(input.sourceUnitCost, "sourceUnitCost");
      return Object.freeze({ ...base, sourceRef, condition: input.condition, sellableQuantityIncrease: "0", inventoryValueIncrease: money(Decimal.from("0")), unroundedInventoryValueIncrease: "0", status: input.condition === "quarantined" ? "awaiting-inspection" : "excluded-pending-approved-recoverable-value", trace: Object.freeze(["validate-original-sale-reference", "exclude-non-restockable-return-from-sellable-stock"]) });
    }
    if (!Object.hasOwn(input, "sourceUnitCost")) fail("MISSING_ORIGINAL_SALE_COST", "Restockable customer returns require the original sale-line COGS unit cost.");
    const unitCost = nonNegative(input.sourceUnitCost, "sourceUnitCost");
    const value = quantity.multiply(unitCost);
    return Object.freeze({ ...base, sourceRef, condition: input.condition, sourceUnitCost: unitCost.toString(), sellableQuantityIncrease: quantity.toString(), inventoryValueIncrease: money(value), unroundedInventoryValueIncrease: value.toString(), status: "valued-at-original-sale-cogs", trace: Object.freeze(["validate-original-sale-reference-and-cogs", "value-restockable-return-at-original-sale-cogs"]) });
  }

  if (input.eventType === "supplier-return") {
    const sourceRef = reference(input.sourceRef, "sourceRef");
    if (input.method === "fifo") {
      if (!Object.hasOwn(input, "sourceUnitCost")) fail("MISSING_ORIGINAL_RECEIPT_COST", "FIFO supplier returns require the referenced original receipt unit cost.");
      if (!Object.hasOwn(input, "sourceRemainingQuantity")) fail("MISSING_ORIGINAL_RECEIPT_QUANTITY", "FIFO supplier returns require the referenced receipt layer's remaining quantity.");
      const sourceRemainingQuantity = nonNegative(input.sourceRemainingQuantity, "sourceRemainingQuantity");
      if (quantity.compare(sourceRemainingQuantity) > 0) fail("SUPPLIER_RETURN_EXCEEDS_SOURCE_LAYER", "Supplier return quantity exceeds the referenced receipt layer's supplied remaining quantity.");
      const unitCost = nonNegative(input.sourceUnitCost, "sourceUnitCost");
      const value = quantity.multiply(unitCost);
      return Object.freeze({ ...base, sourceRef, sourceRemainingQuantity: sourceRemainingQuantity.toString(), sourceUnitCost: unitCost.toString(), sellableQuantityDecrease: quantity.toString(), sourceLayerRemainingAfterReturn: sourceRemainingQuantity.subtract(quantity).toString(), inventoryValueDecrease: money(value), unroundedInventoryValueDecrease: value.toString(), status: "valued-at-referenced-receipt-cost", trace: Object.freeze(["validate-original-receipt-reference-cost-and-available-quantity", "value-fifo-supplier-return-at-referenced-receipt-cost"]) });
    }
    if (!Array.isArray(input.layers) || input.layers.length === 0) fail("MISSING_INVENTORY_EVENT_COST_LAYERS", "Weighted-average supplier returns require current carrying-value layers.");
    const costing = calculateInventoryCosting({ method: "weighted-average", layers: input.layers, issueQuantity: quantity.toString(), currencyScale, precision });
    return Object.freeze({ ...base, sourceRef, sellableQuantityDecrease: quantity.toString(), inventoryValueDecrease: costing.issueCost, unroundedInventoryValueDecrease: costing.unroundedIssueCost, status: "valued-at-current-weighted-average-carrying-cost", weightedAverageAssumption: "Batch valuation of supplied current layers; not a perpetual ledger.", trace: Object.freeze(["validate-original-receipt-reference-and-current-valuation-pool", "value-supplier-return-at-supplied-weighted-average-carrying-cost"]) });
  }

  if (input.eventType === "adjustment-in") {
    const approvalRef = reference(input.approvalRef, "approvalRef");
    if (!Object.hasOwn(input, "unitCost")) fail("MISSING_APPROVED_ADJUSTMENT_COST", "Positive adjustments require an approved unitCost.");
    const unitCost = nonNegative(input.unitCost, "unitCost");
    if (unitCost.compare("0") <= 0) fail("INVALID_APPROVED_ADJUSTMENT_COST", "Positive adjustments require an approved unitCost greater than zero.");
    const value = quantity.multiply(unitCost);
    const result = { ...base, approvalRef, unitCost: unitCost.toString(), sellableQuantityIncrease: quantity.toString(), inventoryValueIncrease: money(value), unroundedInventoryValueIncrease: value.toString(), status: "valued-at-approved-adjustment-cost" };
    if (input.method === "fifo") result.newCostLayer = Object.freeze({ id: approvalRef, quantity: quantity.toString(), unitCost: unitCost.toString() });
    else {
      if (!Array.isArray(input.layers) || input.layers.length === 0) fail("MISSING_WEIGHTED_AVERAGE_LAYERS", "Weighted-average adjustments require the current valuation layers.");
      const pool = calculateInventoryCosting({ method: "weighted-average", layers: input.layers, issueQuantity: "0", currencyScale, precision });
      const totalQty = Decimal.from(pool.totalReceivedQuantity).add(quantity);
      const totalValue = Decimal.from(pool.totalReceivedValue).add(value);
      result.postAdjustmentWeightedAverageUnitCost = totalValue.divide(totalQty, precision).value.toString();
      result.weightedAverageAssumption = "Batch valuation of supplied current layers plus this adjustment; not a perpetual ledger."; 
    }
    return Object.freeze({ ...result, trace: Object.freeze(["validate-adjustment-approval-and-cost", input.method === "fifo" ? "create-distinct-approved-cost-layer" : "blend-approved-adjustment-into-supplied-valuation-pool"]) });
  }

  if (!Array.isArray(input.layers) || input.layers.length === 0) fail("MISSING_INVENTORY_EVENT_COST_LAYERS", "Outflow events require current cost layers.");
  const costing = calculateInventoryCosting({ method: input.method, layers: input.layers, issueQuantity: quantity.toString(), currencyScale, precision });
  const outflowType = input.eventType === "write-off" ? "inventory-loss" : "stock-adjustment";
  return Object.freeze({ ...base, classification: outflowType, sellableQuantityDecrease: quantity.toString(), carryingCostRemoved: costing.issueCost, unroundedCarryingCostRemoved: costing.unroundedIssueCost, remainingQuantity: costing.remainingQuantity, remainingInventoryValue: costing.remainingInventoryValue, status: "valued-at-current-carrying-cost", trace: Object.freeze(["validate-current-cost-layers", input.method === "fifo" ? "consume-current-fifo-layers" : "apply-supplied-batch-weighted-average", input.eventType === "write-off" ? "classify-cost-as-inventory-loss-not-sales-cogs" : "classify-cost-as-negative-stock-adjustment"]) });
}