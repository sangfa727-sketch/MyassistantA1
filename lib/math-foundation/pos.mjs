import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const nonNegative = (value, field) => {
  const parsed = Decimal.from(value);
  if (parsed.compare("0") < 0) fail("NEGATIVE_POS_VALUE", field + " cannot be negative.");
  return parsed;
};
const percent = (value, field, maximum = null) => {
  const parsed = nonNegative(value, field);
  if (maximum !== null && parsed.compare(String(maximum)) > 0) fail("INVALID_POS_PERCENT", field + " cannot exceed " + maximum + "%.");
  return parsed;
};
const currencyScaleCheck = scale => {
  if (!Number.isInteger(scale) || scale < 0 || scale > 6) fail("INVALID_CURRENCY_SCALE", "currencyScale must be an integer from 0 to 6.");
};
const roundMoney = (value, scale) => roundDecimal(value, scale, "half-away-from-zero");
const sum = values => values.reduce((total, value) => total.add(value), Decimal.from("0"));

/**
 * Calculate a POS sale from supplied prices and tax policy.
 * Tax is computed per line after line discount; callers remain responsible for
 * supplying legally correct tax rates and the configured inclusive/exclusive mode.
 */
export function calculatePosSale(input = {}) {
  assertPlainDataObject(input, { invalidCode: "INVALID_POS_INPUT", unexpectedCode: "UNEXPECTED_POS_FIELD", allowedFields: ["lines", "currencyScale", "precision"], label: "POS sale input" });
  const { lines, currencyScale = 2, precision = 12 } = input;
  currencyScaleCheck(currencyScale);
  if (!Number.isInteger(precision) || precision < currencyScale || precision > 24) fail("INVALID_POS_PRECISION", "precision must be an integer at least currencyScale and at most 24.");
  assertDenseDataArray(lines, { invalidCode: "INVALID_POS_LINES", label: "POS sale lines", maxLength: 1000 });
  if (lines.length < 1) fail("INVALID_POS_LINES", "A sale must contain 1-1000 lines.");

  const seen = new Set();
  const normalized = lines.map((line, index) => {
    const fields = ["lineId", "quantity", "unitPrice", "discountPercent", "taxRatePercent", "taxMode"];
    assertPlainDataObject(line, { invalidCode: "INVALID_POS_LINE", unexpectedCode: "UNEXPECTED_POS_FIELD", allowedFields: fields, label: "POS line " + index });
    for (const key of fields) if (!Object.hasOwn(line, key)) fail("MISSING_POS_FIELD", "Missing POS line field: " + key + ".");
    if (typeof line.lineId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(line.lineId) || seen.has(line.lineId)) fail("INVALID_POS_LINE_ID", "Each POS line needs a unique safe lineId.");
    seen.add(line.lineId);
    if (line.taxMode !== "exclusive" && line.taxMode !== "inclusive") fail("INVALID_POS_TAX_MODE", "taxMode must be exclusive or inclusive.");
    const quantity = nonNegative(line.quantity, "quantity");
    if (quantity.compare("0") === 0) fail("ZERO_POS_QUANTITY", "quantity must be greater than zero.");
    const unitPrice = nonNegative(line.unitPrice, "unitPrice");
    const discountPercent = percent(line.discountPercent, "discountPercent", 100);
    const taxRatePercent = percent(line.taxRatePercent, "taxRatePercent");
    const grossBeforeDiscount = quantity.multiply(unitPrice);
    const rawDiscount = grossBeforeDiscount.multiply(discountPercent).divide("100", precision + 2).value;
    const discount = roundMoney(rawDiscount, currencyScale);
    const discountedAmount = roundMoney(grossBeforeDiscount.subtract(discount), currencyScale);
    let netAmount;
    let taxAmount;
    let totalAmount;
    if (line.taxMode === "exclusive") {
      netAmount = discountedAmount;
      taxAmount = roundMoney(netAmount.multiply(taxRatePercent).divide("100", precision + 2).value, currencyScale);
      totalAmount = netAmount.add(taxAmount);
    } else {
      totalAmount = discountedAmount;
      netAmount = roundMoney(totalAmount.multiply("100").divide(Decimal.from("100").add(taxRatePercent), precision + 2).value, currencyScale);
      taxAmount = totalAmount.subtract(netAmount);
    }
    return Object.freeze({
      lineId: line.lineId,
      quantity: quantity.toString(),
      unitPrice: unitPrice.toString(),
      grossBeforeDiscount: roundMoney(grossBeforeDiscount, currencyScale).toString(),
      discountPercent: discountPercent.toString(),
      discountAmount: discount.toString(),
      netAmount: netAmount.toString(),
      taxRatePercent: taxRatePercent.toString(),
      taxMode: line.taxMode,
      taxAmount: taxAmount.toString(),
      totalAmount: totalAmount.toString()
    });
  });
  const gross = sum(normalized.map(x => Decimal.from(x.grossBeforeDiscount)));
  const discounts = sum(normalized.map(x => Decimal.from(x.discountAmount)));
  const net = sum(normalized.map(x => Decimal.from(x.netAmount)));
  const tax = sum(normalized.map(x => Decimal.from(x.taxAmount)));
  const total = sum(normalized.map(x => Decimal.from(x.totalAmount)));
  return Object.freeze({
    ok: true, currencyScale, lineCount: normalized.length,
    grossSubtotal: gross.toString(), discountTotal: discounts.toString(),
    netSubtotal: net.toString(), taxTotal: tax.toString(), totalDue: total.toString(),
    lines: Object.freeze(normalized),
    rounding: "half-away-from-zero per line",
    trace: Object.freeze(["validate-sale-and-lines", "calculate-line-discounts", "apply-line-tax-mode", "round-per-line", "aggregate-sale-totals"])
  });
}

/** Reconcile cash/card/etc. tenders against a calculated sale; does not charge or move money. */
export function reconcilePosTenders(input = {}) {
  assertPlainDataObject(input, { invalidCode: "INVALID_POS_INPUT", unexpectedCode: "UNEXPECTED_POS_FIELD", allowedFields: ["totalDue", "tenders", "currencyScale"], label: "Tender input" });
  const { totalDue, tenders, currencyScale = 2 } = input;
  currencyScaleCheck(currencyScale);
  const due = nonNegative(totalDue, "totalDue");
  assertDenseDataArray(tenders, { invalidCode: "INVALID_POS_TENDERS", label: "Tender entries", maxLength: 20 });
  const seen = new Set();
  const normalized = tenders.map((tender, index) => {
    assertPlainDataObject(tender, { invalidCode: "INVALID_POS_TENDER", unexpectedCode: "UNEXPECTED_POS_FIELD", allowedFields: ["tenderId", "method", "amount"], label: "Tender " + index });
    for (const key of ["tenderId", "method", "amount"]) if (!Object.hasOwn(tender, key)) fail("MISSING_POS_FIELD", "Missing tender property: " + key + ".");
    if (typeof tender.tenderId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(tender.tenderId) || seen.has(tender.tenderId)) fail("INVALID_POS_TENDER_ID", "Each tender needs a unique safe tenderId.");
    if (typeof tender.method !== "string" || tender.method.trim().length < 1 || tender.method.length > 40) fail("INVALID_POS_PAYMENT_METHOD", "Payment method must contain 1-40 characters.");
    seen.add(tender.tenderId);
    return Object.freeze({ tenderId: tender.tenderId, method: tender.method.trim(), amount: roundMoney(nonNegative(tender.amount, "tender amount"), currencyScale).toString() });
  });
  const received = sum(normalized.map(x => Decimal.from(x.amount)));
  const balance = received.subtract(due);
  return Object.freeze({
    ok: true, totalDue: due.toString(), totalTendered: received.toString(),
    amountOutstanding: balance.compare("0") < 0 ? balance.multiply("-1").toString() : "0",
    changeDue: balance.compare("0") > 0 ? balance.toString() : "0",
    settlementStatus: balance.compare("0") < 0 ? "underpaid" : balance.compare("0") > 0 ? "overpaid" : "paid",
    tenders: Object.freeze(normalized),
    trace: Object.freeze(["validate-tenders", "round-tender-amounts", "sum-tenders", "reconcile-against-sale-total"])
  });
}
