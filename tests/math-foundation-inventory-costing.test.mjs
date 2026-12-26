import test from "node:test";
import assert from "node:assert/strict";
import { calculateInventoryCosting } from "../lib/math-foundation/inventory-costing.mjs";

const layers = [
  { id: "receipt-1", quantity: "10", unitCost: "2.00" },
  { id: "receipt-2", quantity: "5", unitCost: "4.00" }
];

test("FIFO consumes oldest receipt layers and preserves remaining layer costs", () => {
  const result = calculateInventoryCosting({ method: "fifo", layers, issueQuantity: "12" });
  assert.equal(result.issueCost, "28.00");
  assert.equal(result.remainingQuantity, "3");
  assert.equal(result.remainingInventoryValue, "12.00");
  assert.deepEqual(result.allocations.map(x => [x.layerId, x.quantity]), [["receipt-1", "10"], ["receipt-2", "2"]]);
  assert.deepEqual(result.remainingLayers, [{ id: "receipt-2", quantity: "3", unitCost: "4" }]);
});

test("weighted average applies blended cost to issues and remaining inventory", () => {
  const result = calculateInventoryCosting({ method: "weighted-average", layers, issueQuantity: "3" });
  assert.equal(result.weightedAverageUnitCost, "2.66666667");
  assert.equal(result.issueCost, "8.00");
  assert.equal(result.remainingQuantity, "12");
  assert.equal(result.remainingInventoryValue, "32.00");
  assert.equal(result.remainingLayers.length, 1);
  assert.equal(result.remainingLayers[0].unitCost, "2.66666667");
  assert.equal(result.unroundedRemainingInventoryValue, "32.00000004");
  assert.equal(result.unroundedCostingRoundingVariance, "-0.00000005");
  assert.equal(result.remainingLayers[0].quantity, "12");
});

test("zero issue is a no-op and full issue leaves no cost layers", () => {
  const zero = calculateInventoryCosting({ method: "fifo", layers, issueQuantity: "0" });
  assert.equal(zero.issueCost, "0.00");
  assert.equal(zero.remainingLayers.length, 2);
  const full = calculateInventoryCosting({ method: "weighted-average", layers, issueQuantity: "15" });
  assert.equal(full.remainingQuantity, "0");
  assert.equal(full.remainingInventoryValue, "0.00");
  assert.deepEqual(full.remainingLayers, []);
});

test("costing rejects invalid method, insufficient stock, duplicate IDs and malformed layers", () => {
  assert.throws(() => calculateInventoryCosting({ method: "lifo", layers }), { code: "INVALID_COSTING_METHOD" });
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers, issueQuantity: "16" }), { code: "INSUFFICIENT_COSTED_STOCK" });
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers: [layers[0], layers[0]] }), { code: "INVALID_COST_LAYER_ID" });
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers: [{ id: "x", quantity: "0", unitCost: "2" }] }), { code: "INVALID_COST_LAYER_QUANTITY" });
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers: [{ id: "x", quantity: "1", unitCost: "-1" }] }), { code: "NEGATIVE_COSTING_VALUE" });
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers: [{ id: "x", quantity: "1", unitCost: "2", extra: true }] }), { code: "UNEXPECTED_COST_LAYER_FIELD" });
});

test("costing rejects unexpected top-level fields and invalid precision settings", () => {
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers, unexpected: true }), { code: "UNEXPECTED_COSTING_FIELD" });
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers, precision: 27 }), { code: "INVALID_PRECISION" });
  assert.throws(() => calculateInventoryCosting({ method: "weighted-average", layers, currencyScale: 2, precision: 1 }), { code: "INVALID_PRECISION" });
  assert.throws(() => calculateInventoryCosting({ method: "fifo", layers, currencyScale: 7 }), { code: "INVALID_CURRENCY_SCALE" });
  assert.throws(() => calculateInventoryCosting(null), { code: "INVALID_COSTING_INPUT" });
});
