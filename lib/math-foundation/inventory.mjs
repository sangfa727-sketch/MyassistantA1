import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const validateObject = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_INVENTORY_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_INVENTORY_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const amount = (value, field) => {
  const parsed = Decimal.from(value);
  if (parsed.compare("0") < 0) fail("NEGATIVE_INVENTORY_VALUE", field + " cannot be negative.");
  return parsed;
};
const precisionCheck = precision => {
  if (!Number.isInteger(precision) || precision < 0 || precision > 26) fail("INVALID_PRECISION", "Precision must be an integer from 0 to 26.");
};

/** Calculate physical and available stock without mutating inventory records. */
export function calculateInventoryPosition(input = {}) {
  validateObject(input, ["onHand", "reserved", "allocated", "onOrder", "reorderPoint", "precision"], "inventory position");
  const { onHand, reserved = "0", allocated = "0", onOrder = "0", reorderPoint, precision = 8 } = input;
  precisionCheck(precision);
  const physical = amount(onHand, "onHand");
  const held = amount(reserved, "reserved");
  const allocatedQty = amount(allocated, "allocated");
  const incoming = amount(onOrder, "onOrder");
  const threshold = amount(reorderPoint, "reorderPoint");
  if (held.add(allocatedQty).compare(physical) > 0) {
    fail("INVENTORY_COMMITMENT_EXCEEDS_STOCK", "Reserved plus allocated quantity cannot exceed on-hand stock.");
  }
  const available = physical.subtract(held).subtract(allocatedQty);
  const position = available.add(incoming);
  const reorderRequired = position.compare(threshold) <= 0;
  const suggestedOrder = reorderRequired ? threshold.subtract(position) : Decimal.from("0");
  return Object.freeze({
    ok: true,
    onHand: physical.toString(),
    reserved: held.toString(),
    allocated: allocatedQty.toString(),
    availableToSell: available.toString(),
    onOrder: incoming.toString(),
    inventoryPosition: position.toString(),
    reorderPoint: threshold.toString(),
    reorderRequired,
    suggestedOrderQuantity: suggestedOrder.toString(),
    precision,
    trace: Object.freeze(["validate-non-negative-stock-quantities", "subtract-reserved-and-allocated", "add-incoming-stock", "compare-with-reorder-point"])
  });
}

/** Calculate reorder point from average daily demand, lead time, and separately calculated safety stock. */
export function calculateReorderPoint(input = {}) {
  validateObject(input, ["averageDailyDemand", "leadTimeDays", "safetyStock", "precision"], "reorder point");
  const { averageDailyDemand, leadTimeDays, safetyStock = "0", precision = 8 } = input;
  precisionCheck(precision);
  const demand = amount(averageDailyDemand, "averageDailyDemand");
  const leadTime = amount(leadTimeDays, "leadTimeDays");
  const buffer = amount(safetyStock, "safetyStock");
  const demandDuringLeadTime = demand.multiply(leadTime);
  const reorderPoint = demandDuringLeadTime.add(buffer);
  return Object.freeze({
    ok: true,
    averageDailyDemand: demand.toString(),
    leadTimeDays: leadTime.toString(),
    demandDuringLeadTime: demandDuringLeadTime.toString(),
    safetyStock: buffer.toString(),
    reorderPoint: reorderPoint.toString(),
    precision,
    trace: Object.freeze(["validate-demand-lead-time-and-safety-stock", "calculate-lead-time-demand", "add-safety-stock"])
  });
}

/** Calculate safety stock when standard deviation is already expressed over the replenishment lead-time horizon. */
export function calculateSafetyStock(input = {}) {
  validateObject(input, ["serviceFactor", "leadTimeDemandStdDev", "precision"], "safety stock");
  const { serviceFactor, leadTimeDemandStdDev, precision = 8 } = input;
  precisionCheck(precision);
  const factor = Decimal.from(serviceFactor);
  if (factor.compare("0") <= 0) fail("INVALID_SERVICE_FACTOR", "serviceFactor must be greater than zero.");
  const deviation = amount(leadTimeDemandStdDev, "leadTimeDemandStdDev");
  const safetyStock = factor.multiply(deviation);
  return Object.freeze({
    ok: true,
    serviceFactor: factor.toString(),
    leadTimeDemandStdDev: deviation.toString(),
    safetyStock: safetyStock.divide("1", precision).value.toString(),
    precision,
    assumption: "leadTimeDemandStdDev is the standard deviation of demand over the full replenishment lead-time horizon",
    trace: Object.freeze(["validate-service-factor-and-demand-deviation", "multiply-service-factor-by-lead-time-demand-deviation"])
  });
}

/** Calculate inventory turnover and days inventory outstanding from period COGS and average inventory value. */
export function calculateInventoryTurnover(input = {}) {
  validateObject(input, ["costOfGoodsSold", "openingInventoryValue", "closingInventoryValue", "periodDays", "precision"], "inventory turnover");
  const { costOfGoodsSold, openingInventoryValue, closingInventoryValue, periodDays = 365, precision = 8 } = input;
  precisionCheck(precision);
  const cogs = amount(costOfGoodsSold, "costOfGoodsSold");
  const opening = amount(openingInventoryValue, "openingInventoryValue");
  const closing = amount(closingInventoryValue, "closingInventoryValue");
  const days = amount(periodDays, "periodDays");
  if (days.compare("0") <= 0) fail("INVALID_INVENTORY_PERIOD", "periodDays must be greater than zero.");
  const average = opening.add(closing).divide("2", precision + 4).value;
  if (average.compare("0") === 0) {
    if (cogs.compare("0") > 0) fail("ZERO_AVERAGE_INVENTORY", "Positive COGS cannot be divided by zero average inventory.");
    return Object.freeze({ ok: true, costOfGoodsSold: cogs.toString(), averageInventoryValue: "0", turnover: null, daysInventoryOutstanding: null, periodDays: days.toString(), status: "no-inventory-activity", precision });
  }
  const turnover = cogs.divide(average, precision);
  const daysOnHand = turnover.value.compare("0") === 0 ? null : days.divide(turnover.value, precision).value;
  return Object.freeze({
    ok: true,
    costOfGoodsSold: cogs.toString(),
    openingInventoryValue: opening.toString(),
    closingInventoryValue: closing.toString(),
    averageInventoryValue: average.toString(),
    turnover: turnover.value.toString(),
    daysInventoryOutstanding: daysOnHand?.toString() ?? null,
    periodDays: days.toString(),
    status: cogs.compare("0") === 0 ? "no-cogs" : "calculated",
    precision,
    trace: Object.freeze(["validate-period-and-inventory-values", "calculate-average-inventory", "divide-period-cogs-by-average-inventory", "derive-days-inventory-outstanding"])
  });
}

/** Value a quantity at an explicitly supplied unit cost and round only the final currency amount. */
export function calculateInventoryValuation(input = {}) {
  validateObject(input, ["quantity", "unitCost", "currencyScale"], "inventory valuation");
  const { quantity, unitCost, currencyScale = 2 } = input;
  if (!Number.isInteger(currencyScale) || currencyScale < 0 || currencyScale > 6) fail("INVALID_CURRENCY_SCALE", "currencyScale must be an integer from 0 to 6.");
  const qty = amount(quantity, "quantity");
  const cost = amount(unitCost, "unitCost");
  const rawValue = qty.multiply(cost);
  const rounded = roundDecimal(rawValue, currencyScale, "half-away-from-zero");
  return Object.freeze({
    ok: true,
    quantity: qty.toString(),
    unitCost: cost.toString(),
    unroundedValue: rawValue.toString(),
    inventoryValue: rounded.toString(),
    exactAtCurrencyScale: rawValue.compare(rounded) === 0,
    currencyScale,
    roundingMode: "half-away-from-zero",
    trace: Object.freeze(["validate-non-negative-quantity-and-unit-cost", "multiply-quantity-by-unit-cost", "round-final-value-to-currency-scale"])
  });
}

/** Reconcile a period's stock movements; this is a calculation only, not a stock-ledger write. */
export function calculateInventoryMovement(input = {}) {
  validateObject(input, ["openingQuantity", "receivedQuantity", "soldQuantity", "supplierReturns", "customerReturns", "adjustmentsIn", "adjustmentsOut"], "inventory movement");
  const { openingQuantity, receivedQuantity = "0", soldQuantity = "0", supplierReturns = "0", customerReturns = "0", adjustmentsIn = "0", adjustmentsOut = "0" } = input;
  const opening = amount(openingQuantity, "openingQuantity");
  const received = amount(receivedQuantity, "receivedQuantity");
  const sold = amount(soldQuantity, "soldQuantity");
  const returnedToSupplier = amount(supplierReturns, "supplierReturns");
  const returnedByCustomer = amount(customerReturns, "customerReturns");
  const additions = amount(adjustmentsIn, "adjustmentsIn");
  const deductions = amount(adjustmentsOut, "adjustmentsOut");
  const closing = opening.add(received).add(returnedByCustomer).add(additions).subtract(sold).subtract(returnedToSupplier).subtract(deductions);
  if (closing.compare("0") < 0) fail("NEGATIVE_STOCK_BALANCE", "Stock movements would produce a negative closing quantity.");
  return Object.freeze({
    ok: true,
    openingQuantity: opening.toString(),
    receivedQuantity: received.toString(),
    soldQuantity: sold.toString(),
    supplierReturns: returnedToSupplier.toString(),
    customerReturns: returnedByCustomer.toString(),
    adjustmentsIn: additions.toString(),
    adjustmentsOut: deductions.toString(),
    closingQuantity: closing.toString(),
    trace: Object.freeze(["validate-stock-movements", "add-receipts-returns-and-positive-adjustments", "subtract-sales-supplier-returns-and-negative-adjustments"])
  });
}
