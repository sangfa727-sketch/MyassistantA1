import test from "node:test";
import assert from "node:assert/strict";
import { calculateInventoryReconciliation } from "../lib/math-foundation/inventory-reconciliation.mjs";

const openingLayers = [{ id: "opening-1", quantity: "10", unitCost: "2.00" }];
const receiptLayers = [{ id: "receipt-1", quantity: "5", unitCost: "4.00" }];

test("FIFO reconciles opening stock, purchases, sales COGS and closing inventory", () => {
  const result = calculateInventoryReconciliation({
    method: "fifo", openingLayers, receiptLayers, soldQuantity: "12"
  });
  assert.equal(result.openingQuantity, "10");
  assert.equal(result.receivedQuantity, "5");
  assert.equal(result.soldQuantity, "12");
  assert.equal(result.closingQuantity, "3");
  assert.equal(result.openingInventoryValue, "20");
  assert.equal(result.receivedInventoryValue, "20");
  assert.equal(result.costOfGoodsSold, "28.00");
  assert.equal(result.closingInventoryValue, "12.00");
  assert.equal(result.quantityReconciled, true);
  assert.equal(result.valueReconciled, true);
});

test("weighted average exposes precision variance while reconciling exact source values", () => {
  const result = calculateInventoryReconciliation({
    method: "weighted-average", openingLayers, receiptLayers, soldQuantity: "3"
  });
  assert.equal(result.closingQuantity, "12");
  assert.equal(result.costOfGoodsSold, "8.00");
  assert.equal(result.closingInventoryValue, "32.00");
  assert.equal(result.unroundedCostingRoundingVariance, "-0.00000005");
  assert.equal(result.valueReconciled, true);
});

test("zero and full issues reconcile without negative closing stock", () => {
  const zero = calculateInventoryReconciliation({ method: "fifo", openingLayers, receiptLayers, soldQuantity: "0" });
  assert.equal(zero.closingQuantity, "15");
  assert.equal(zero.costOfGoodsSold, "0.00");
  const full = calculateInventoryReconciliation({ method: "fifo", openingLayers, receiptLayers, soldQuantity: "15" });
  assert.equal(full.closingQuantity, "0");
  assert.equal(full.closingInventoryValue, "0.00");
});

test("rejects duplicate IDs, malformed layers, unexpected fields and over-issue", () => {
  assert.throws(() => calculateInventoryReconciliation({ method: "fifo", openingLayers, receiptLayers: [{ ...receiptLayers[0], id: "opening-1" }], soldQuantity: "1" }), { code: "DUPLICATE_RECONCILIATION_LAYER_ID" });
  assert.throws(() => calculateInventoryReconciliation({ method: "fifo", openingLayers: [{ id: "x", quantity: "0", unitCost: "1" }], receiptLayers: [], soldQuantity: "0" }), { code: "INVALID_RECONCILIATION_LAYER_QUANTITY" });
  assert.throws(() => calculateInventoryReconciliation({ method: "fifo", openingLayers, receiptLayers, soldQuantity: "16" }), { code: "INSUFFICIENT_COSTED_STOCK" });
  assert.throws(() => calculateInventoryReconciliation({ method: "fifo", openingLayers, receiptLayers, soldQuantity: "1", surprise: true }), { code: "UNEXPECTED_RECONCILIATION_FIELD" });
});

test("rejects sparse layer arrays instead of leaking a runtime TypeError", () => {
  const sparse = new Array(1);
  assert.throws(() => calculateInventoryReconciliation({ method: "fifo", openingLayers: sparse, receiptLayers: [], soldQuantity: "0" }), { code: "SPARSE_RECONCILIATION_LAYERS" });
});

test("requires valid layer arrays and at least one cost layer", () => {
  assert.throws(() => calculateInventoryReconciliation({ method: "fifo", openingLayers: null, receiptLayers: [], soldQuantity: "0" }), { code: "INVALID_RECONCILIATION_LAYERS" });
  assert.throws(() => calculateInventoryReconciliation({ method: "fifo", openingLayers: [], receiptLayers: [], soldQuantity: "0" }), { code: "EMPTY_RECONCILIATION_LAYERS" });
  assert.throws(() => calculateInventoryReconciliation(null), { code: "INVALID_RECONCILIATION_INPUT" });
});
