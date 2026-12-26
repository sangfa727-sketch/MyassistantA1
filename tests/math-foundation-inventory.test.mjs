import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateInventoryPosition,
  calculateReorderPoint,
  calculateSafetyStock,
  calculateInventoryTurnover,
  calculateInventoryValuation,
  calculateInventoryMovement
} from "../lib/math-foundation/inventory.mjs";

test("inventory position subtracts commitments and includes incoming stock", () => {
  const result = calculateInventoryPosition({
    onHand: "100", reserved: "10", allocated: "5", onOrder: "20", reorderPoint: "110"
  });
  assert.equal(result.availableToSell, "85");
  assert.equal(result.inventoryPosition, "105");
  assert.equal(result.reorderRequired, true);
  assert.equal(result.suggestedOrderQuantity, "5");
});

test("inventory position handles exact reorder threshold and rejects over-commitment", () => {
  const atThreshold = calculateInventoryPosition({ onHand: "20", reserved: "5", allocated: "5", reorderPoint: "10" });
  assert.equal(atThreshold.reorderRequired, true);
  assert.equal(atThreshold.suggestedOrderQuantity, "0");
  assert.throws(() => calculateInventoryPosition({ onHand: "10", reserved: "6", allocated: "5", reorderPoint: "2" }), { code: "INVENTORY_COMMITMENT_EXCEEDS_STOCK" });
});

test("reorder point combines lead-time demand and explicit safety stock", () => {
  const result = calculateReorderPoint({ averageDailyDemand: "12.5", leadTimeDays: "4", safetyStock: "15" });
  assert.equal(result.demandDuringLeadTime, "50");
  assert.equal(result.reorderPoint, "65");
});

test("safety stock uses lead-time demand deviation supplied by the caller", () => {
  const result = calculateSafetyStock({ serviceFactor: "1.65", leadTimeDemandStdDev: "8" });
  assert.equal(result.safetyStock, "13.2");
  assert.match(result.assumption, /full replenishment lead-time horizon/);
  assert.throws(() => calculateSafetyStock({ serviceFactor: "0", leadTimeDemandStdDev: "8" }), { code: "INVALID_SERVICE_FACTOR" });
});

test("inventory turnover and days on hand use average inventory value", () => {
  const result = calculateInventoryTurnover({
    costOfGoodsSold: "600", openingInventoryValue: "100", closingInventoryValue: "200", periodDays: "365"
  });
  assert.equal(result.averageInventoryValue, "150");
  assert.equal(result.turnover, "4");
  assert.equal(result.daysInventoryOutstanding, "91.25");
});

test("inventory turnover handles zero COGS and rejects impossible positive COGS with zero average inventory", () => {
  const noCogs = calculateInventoryTurnover({ costOfGoodsSold: "0", openingInventoryValue: "50", closingInventoryValue: "50" });
  assert.equal(noCogs.turnover, "0");
  assert.equal(noCogs.daysInventoryOutstanding, null);
  const empty = calculateInventoryTurnover({ costOfGoodsSold: "0", openingInventoryValue: "0", closingInventoryValue: "0" });
  assert.equal(empty.status, "no-inventory-activity");
  assert.equal(empty.turnover, null);
  assert.throws(() => calculateInventoryTurnover({ costOfGoodsSold: "1", openingInventoryValue: "0", closingInventoryValue: "0" }), { code: "ZERO_AVERAGE_INVENTORY" });
});

test("inventory valuation rounds only the final extended value", () => {
  const result = calculateInventoryValuation({ quantity: "3", unitCost: "1.005", currencyScale: 2 });
  assert.equal(result.unroundedValue, "3.015");
  assert.equal(result.inventoryValue, "3.02");
  assert.equal(result.exactAtCurrencyScale, false);
});

test("inventory movement reconciles receipts, sales, returns and adjustments", () => {
  const result = calculateInventoryMovement({
    openingQuantity: "50", receivedQuantity: "20", soldQuantity: "30",
    supplierReturns: "2", customerReturns: "3", adjustmentsIn: "1", adjustmentsOut: "4"
  });
  assert.equal(result.closingQuantity, "38");
  assert.throws(() => calculateInventoryMovement({ openingQuantity: "1", soldQuantity: "2" }), { code: "NEGATIVE_STOCK_BALANCE" });
});

test("inventory functions reject malformed objects, unknown fields, negative quantities and invalid precision", () => {
  assert.throws(() => calculateInventoryPosition(null), { code: "INVALID_INVENTORY_INPUT" });
  assert.throws(() => calculateInventoryPosition({ onHand: "1", reorderPoint: "0", unexpected: true }), { code: "UNEXPECTED_INVENTORY_FIELD" });
  assert.throws(() => calculateInventoryPosition({ onHand: "-1", reorderPoint: "0" }), { code: "NEGATIVE_INVENTORY_VALUE" });
  assert.throws(() => calculateInventoryPosition({ onHand: "1", reorderPoint: "0", precision: 27 }), { code: "INVALID_PRECISION" });
  assert.throws(() => calculateInventoryValuation({ quantity: "1", unitCost: "1", currencyScale: 7 }), { code: "INVALID_CURRENCY_SCALE" });
  assert.throws(() => calculateInventoryTurnover({ costOfGoodsSold: "1", openingInventoryValue: "1", closingInventoryValue: "1", periodDays: "0" }), { code: "INVALID_INVENTORY_PERIOD" });
});

test("inventory rejects accessor, symbol and non-enumerable input properties without executing getters", () => {
  let getterCalls = 0;
  const accessorInput = { onHand: "1", reorderPoint: "0" };
  Object.defineProperty(accessorInput, "precision", { enumerable: true, get() { getterCalls += 1; return 8; } });
  assert.throws(() => calculateInventoryPosition(accessorInput), { code: "INVALID_INVENTORY_INPUT" });
  const symbolInput = { onHand: "1", reorderPoint: "0" };
  symbolInput[Symbol("hidden")] = true;
  assert.throws(() => calculateInventoryPosition(symbolInput), { code: "INVALID_INVENTORY_INPUT" });
  const hiddenInput = { onHand: "1", reorderPoint: "0" };
  Object.defineProperty(hiddenInput, "precision", { value: 8, enumerable: false });
  assert.throws(() => calculateInventoryPosition(hiddenInput), { code: "INVALID_INVENTORY_INPUT" });
  assert.equal(getterCalls, 0);
});
