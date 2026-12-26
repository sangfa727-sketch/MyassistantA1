import test from "node:test";
import assert from "node:assert/strict";
import { calculateInventoryEventCost } from "../lib/math-foundation/inventory-event-cost.mjs";

const layers = [{ id: "r1", quantity: "10", unitCost: "2" }, { id: "r2", quantity: "5", unitCost: "4" }];

test("restockable customer return restores quantity at original sale-line COGS", () => {
  const result = calculateInventoryEventCost({ eventType: "customer-return", method: "fifo", quantity: "2", condition: "restockable", sourceRef: "sale-line-7", sourceUnitCost: "3.25" });
  assert.equal(result.sellableQuantityIncrease, "2");
  assert.equal(result.inventoryValueIncrease, "6.50");
  assert.equal(result.status, "valued-at-original-sale-cogs");
});

test("quarantined and damaged customer returns do not enter sellable inventory", () => {
  const quarantined = calculateInventoryEventCost({ eventType: "customer-return", method: "fifo", quantity: "1", condition: "quarantined", sourceRef: "sale-line-7" });
  const damaged = calculateInventoryEventCost({ eventType: "customer-return", method: "fifo", quantity: "1", condition: "damaged", sourceRef: "sale-line-7" });
  assert.equal(quarantined.sellableQuantityIncrease, "0");
  assert.equal(quarantined.status, "awaiting-inspection");
  assert.equal(damaged.sellableQuantityIncrease, "0");
  assert.equal(damaged.inventoryValueIncrease, "0.00");
});

test("FIFO supplier return uses the referenced receipt unit cost", () => {
  const result = calculateInventoryEventCost({ eventType: "supplier-return", method: "fifo", quantity: "2", sourceRef: "receipt-line-2", sourceUnitCost: "4", sourceRemainingQuantity: "5" });
  assert.equal(result.inventoryValueDecrease, "8.00");
  assert.equal(result.status, "valued-at-referenced-receipt-cost");
  assert.equal(result.sourceLayerRemainingAfterReturn, "3");
  assert.throws(() => calculateInventoryEventCost({ eventType: "supplier-return", method: "fifo", quantity: "6", sourceRef: "receipt-line-2", sourceUnitCost: "4", sourceRemainingQuantity: "5" }), { code: "SUPPLIER_RETURN_EXCEEDS_SOURCE_LAYER" });
});

test("weighted-average supplier return uses supplied current carrying pool", () => {
  const result = calculateInventoryEventCost({ eventType: "supplier-return", method: "weighted-average", quantity: "3", sourceRef: "receipt-line-2", layers });
  assert.equal(result.inventoryValueDecrease, "8.00");
  assert.equal(result.status, "valued-at-current-weighted-average-carrying-cost");
});

test("positive FIFO adjustment requires approval and creates a distinct cost layer", () => {
  const result = calculateInventoryEventCost({ eventType: "adjustment-in", method: "fifo", quantity: "2", approvalRef: "adjustment-9", unitCost: "5.5" });
  assert.deepEqual(result.newCostLayer, { id: "adjustment-9", quantity: "2", unitCost: "5.5" });
  assert.equal(result.inventoryValueIncrease, "11.00");
});

test("weighted-average adjustment blends approved value into supplied pool", () => {
  const result = calculateInventoryEventCost({ eventType: "adjustment-in", method: "weighted-average", quantity: "1", approvalRef: "adjustment-10", unitCost: "5", layers });
  assert.equal(result.postAdjustmentWeightedAverageUnitCost, "2.8125");
  assert.match(result.weightedAverageAssumption, /not a perpetual ledger/);
});

test("negative adjustment and write-off are valued from current layers and classified separately", () => {
  const adjustment = calculateInventoryEventCost({ eventType: "adjustment-out", method: "fifo", quantity: "12", layers });
  const writeOff = calculateInventoryEventCost({ eventType: "write-off", method: "fifo", quantity: "2", layers });
  assert.equal(adjustment.carryingCostRemoved, "28.00");
  assert.equal(adjustment.classification, "stock-adjustment");
  assert.equal(writeOff.carryingCostRemoved, "4.00");
  assert.equal(writeOff.classification, "inventory-loss");
});

test("event calculator rejects missing references, invalid quantities and insufficient stock", () => {
  assert.throws(() => calculateInventoryEventCost({ eventType: "customer-return", method: "fifo", quantity: "1", condition: "restockable", sourceRef: "s1" }), { code: "MISSING_ORIGINAL_SALE_COST" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "supplier-return", method: "fifo", quantity: "1", sourceRef: "r1" }), { code: "MISSING_ORIGINAL_RECEIPT_COST" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "supplier-return", method: "fifo", quantity: "1", sourceRef: "r1", sourceUnitCost: "2" }), { code: "MISSING_ORIGINAL_RECEIPT_QUANTITY" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "adjustment-in", method: "fifo", quantity: "1", approvalRef: "a1" }), { code: "MISSING_APPROVED_ADJUSTMENT_COST" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "adjustment-in", method: "fifo", quantity: "1", approvalRef: "a1", unitCost: "0" }), { code: "INVALID_APPROVED_ADJUSTMENT_COST" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "adjustment-in", method: "fifo", quantity: "0", approvalRef: "a1", unitCost: "1" }), { code: "INVALID_INVENTORY_EVENT_QUANTITY" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "write-off", method: "fifo", quantity: "16", layers }), { code: "INSUFFICIENT_COSTED_STOCK" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "customer-return", method: "fifo", quantity: "1", condition: "unknown", sourceRef: "s1" }), { code: "INVALID_CUSTOMER_RETURN_CONDITION" });
});

test("event calculator rejects precision below the currency scale", () => {
  assert.throws(() => calculateInventoryEventCost({ eventType: "adjustment-in", method: "weighted-average", quantity: "1", approvalRef: "a1", unitCost: "3", layers, currencyScale: 2, precision: 1 }), { code: "INVALID_PRECISION" });
});

test("event calculator rejects unexpected fields and invalid methods", () => {
  assert.throws(() => calculateInventoryEventCost({ eventType: "write-off", method: "lifo", quantity: "1", layers }), { code: "INVALID_INVENTORY_EVENT_METHOD" });
  assert.throws(() => calculateInventoryEventCost({ eventType: "write-off", method: "fifo", quantity: "1", layers, surprise: true }), { code: "UNEXPECTED_INVENTORY_EVENT_FIELD" });
});