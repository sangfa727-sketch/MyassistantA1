import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";
import { calculatePosSale, reconcilePosTenders } from "./pos.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function nonNegative(value, name) {
  const amount = Decimal.from(value);
  if (amount.compare("0") < 0) fail("INVALID_POS_SETTLEMENT", name + " cannot be negative.");
  return amount;
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}

/**
 * Partial payment / credit sale settlement. The paid-sale integration
 * (pos-inventory-accounting) only accepts exactly-paid sales; real shops
 * also sell on partial payment and credit. This computes the receivable
 * and its aging-ready due date deterministically. It does not persist
 * records, move money or mutate stock.
 */
export function calculatePosCreditSettlement(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_POS_SETTLEMENT", unexpectedCode: "UNEXPECTED_POS_FIELD",
    allowedFields: ["sale", "tenders", "creditApproved", "creditLimit", "existingReceivable", "dueDate"],
    label: "credit settlement input",
  });
  const { sale: saleInput, tenders, creditApproved = false, creditLimit, existingReceivable = 0, dueDate } = input;
  const sale = calculatePosSale(saleInput);
  const tenderResult = reconcilePosTenders({ totalDue: sale.totalDue, tenders, currencyScale: sale.currencyScale });

  if (tenderResult.settlementStatus === "overpaid") {
    return result({
      settlementType: "overpaid",
      totalDue: sale.totalDue,
      totalTendered: tenderResult.totalTendered,
      changeDue: tenderResult.changeDue,
      receivable: "0",
      requiresJournal: "paid-sale",
    });
  }
  if (tenderResult.settlementStatus === "paid") {
    return result({
      settlementType: "paid",
      totalDue: sale.totalDue,
      totalTendered: tenderResult.totalTendered,
      changeDue: "0",
      receivable: "0",
      requiresJournal: "paid-sale",
    });
  }
  // Underpaid: only valid as a credit sale with explicit approval.
  if (creditApproved !== true) {
    fail("CREDIT_NOT_APPROVED", "Underpaid sale requires explicit credit approval; otherwise collect the outstanding amount.");
  }
  const receivable = Decimal.from(tenderResult.amountOutstanding);
  const existing = nonNegative(existingReceivable, "existingReceivable");
  if (creditLimit !== undefined) {
    const limit = nonNegative(creditLimit, "creditLimit");
    if (existing.add(receivable).compare(limit) > 0) {
      fail("CREDIT_LIMIT_EXCEEDED", "Existing receivable plus this sale exceeds the customer's credit limit.");
    }
  }
  if (!dueDate || !Number.isFinite(Date.parse(dueDate))) {
    fail("MISSING_CREDIT_DUE_DATE", "Credit sales need a dueDate so the receivable can be aged and collected.");
  }
  return result({
    settlementType: Decimal.from(tenderResult.totalTendered).compare("0") === 0 ? "full-credit" : "partial-payment",
    totalDue: sale.totalDue,
    totalTendered: tenderResult.totalTendered,
    changeDue: "0",
    receivable: receivable.toString(),
    existingReceivable: existing.toString(),
    totalReceivableAfter: existing.add(receivable).toString(),
    dueDate,
    requiresJournal: "credit-sale-receivable",
  });
}

/**
 * Sales return / refund calculation against an original sale's lines.
 * Returned quantities can never exceed sold quantities; refund value uses
 * the original line prices/discount/tax so the customer is refunded
 * exactly what the returned portion cost. Restock value uses supplied
 * unit costs. Does not persist or move money.
 */
export function calculatePosReturn(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_POS_SETTLEMENT", unexpectedCode: "UNEXPECTED_POS_FIELD",
    allowedFields: ["originalLines", "returnLines", "refundMethod", "currencyScale"],
    label: "pos return input",
  });
  const { originalLines, returnLines, refundMethod = "original-tender", currencyScale = 0 } = input;
  assertDenseDataArray(originalLines, { invalidCode: "INVALID_POS_SETTLEMENT", label: "originalLines", maxLength: 10000 });
  assertDenseDataArray(returnLines, { invalidCode: "INVALID_POS_SETTLEMENT", label: "returnLines", maxLength: 10000 });
  if (returnLines.length === 0) fail("INVALID_POS_SETTLEMENT", "returnLines cannot be empty.");
  if (!["original-tender", "cash", "store-credit", "receivable-reduction"].includes(refundMethod)) {
    fail("INVALID_POS_SETTLEMENT", "refundMethod must be original-tender, cash, store-credit or receivable-reduction.");
  }

  const originals = new Map();
  for (const [index, line] of originalLines.entries()) {
    assertPlainDataObject(line, {
      invalidCode: "INVALID_POS_SETTLEMENT", unexpectedCode: "UNEXPECTED_POS_FIELD",
      allowedFields: ["lineId", "quantity", "unitPrice", "discountPercent", "taxRatePercent", "taxMode", "unitCost"],
      label: "originalLines[" + index + "]",
    });
    if (typeof line.lineId !== "string" || !line.lineId) fail("INVALID_POS_SETTLEMENT", "original line needs a lineId.");
    if (originals.has(line.lineId)) fail("INVALID_POS_SETTLEMENT", "duplicate original lineId: " + line.lineId);
    originals.set(line.lineId, line);
  }

  const seen = new Set();
  let refundSubtotal = Decimal.from("0");
  let refundTax = Decimal.from("0");
  let restockValue = Decimal.from("0");
  const lines = returnLines.map((returnLine, index) => {
    assertPlainDataObject(returnLine, {
      invalidCode: "INVALID_POS_SETTLEMENT", unexpectedCode: "UNEXPECTED_POS_FIELD",
      allowedFields: ["lineId", "quantity", "restock"],
      label: "returnLines[" + index + "]",
    });
    const original = originals.get(returnLine.lineId);
    if (!original) fail("RETURN_LINE_NOT_SOLD", "Returned line was not in the original sale: " + returnLine.lineId);
    if (seen.has(returnLine.lineId)) fail("INVALID_POS_SETTLEMENT", "duplicate return lineId: " + returnLine.lineId);
    seen.add(returnLine.lineId);
    const soldQty = nonNegative(original.quantity, "original quantity");
    const returnQty = nonNegative(returnLine.quantity, "return quantity");
    if (returnQty.compare("0") === 0) fail("INVALID_POS_SETTLEMENT", "return quantity must be above zero.");
    if (returnQty.compare(soldQty) > 0) {
      fail("RETURN_EXCEEDS_SOLD", "Returned quantity exceeds sold quantity for line " + returnLine.lineId);
    }
    // Re-price the returned portion through the same POS engine so
    // discount/tax treatment matches the original sale exactly.
    const repriced = calculatePosSale({
      currencyScale,
      lines: [{
        lineId: returnLine.lineId,
        quantity: returnLine.quantity,
        unitPrice: original.unitPrice,
        discountPercent: original.discountPercent ?? 0,
        taxRatePercent: original.taxRatePercent ?? 0,
        taxMode: original.taxMode ?? "exclusive",
      }],
    });
    const lineRefund = Decimal.from(repriced.totalDue);
    refundSubtotal = refundSubtotal.add(Decimal.from(repriced.netSubtotal));
    refundTax = refundTax.add(Decimal.from(repriced.taxTotal));
    const restock = returnLine.restock !== false;
    let lineRestockValue = Decimal.from("0");
    if (restock) {
      if (original.unitCost === undefined) {
        fail("MISSING_UNIT_COST", "Restocking line " + returnLine.lineId + " needs unitCost so inventory value is exact, not guessed.");
      }
      lineRestockValue = roundDecimal(
        nonNegative(original.unitCost, "unitCost").multiply(returnQty),
        currencyScale, "half-away-from-zero",
      );
      restockValue = restockValue.add(lineRestockValue);
    }
    return Object.freeze({
      lineId: returnLine.lineId,
      returnedQuantity: returnQty.toString(),
      refundAmount: lineRefund.toString(),
      restock,
      restockValue: lineRestockValue.toString(),
    });
  });

  const totalRefund = refundSubtotal.add(refundTax);
  return result({
    refundMethod,
    lines: Object.freeze(lines),
    refundSubtotal: refundSubtotal.toString(),
    refundTax: refundTax.toString(),
    totalRefund: totalRefund.toString(),
    restockValue: restockValue.toString(),
    requiresJournal: refundMethod === "store-credit"
      ? "sales-return-store-credit-liability"
      : refundMethod === "receivable-reduction"
        ? "sales-return-receivable-reduction"
        : "sales-return-refund",
    trace: Object.freeze([
      "returned-quantity-never-exceeds-sold",
      "refund-repriced-through-original-discount-and-tax",
      "restock-valued-at-supplied-unit-cost",
    ]),
  });
}

/**
 * Idempotency contract for POS posting: the same key with the same payload
 * fingerprint is a safe retry; the same key with a different payload is a
 * conflict that must stop, never double-post.
 */
export function checkIdempotency(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_POS_SETTLEMENT", unexpectedCode: "UNEXPECTED_POS_FIELD",
    allowedFields: ["key", "payloadFingerprint", "existing"],
    label: "idempotency input",
  });
  const { key, payloadFingerprint, existing } = input;
  if (typeof key !== "string" || !key.trim()) fail("INVALID_IDEMPOTENCY_KEY", "An idempotency key is required for posting.");
  if (typeof payloadFingerprint !== "string" || !payloadFingerprint.trim()) {
    fail("INVALID_IDEMPOTENCY_KEY", "A payload fingerprint is required so retries can be recognized.");
  }
  if (existing === undefined || existing === null) {
    return result({ decision: "proceed", key, reason: "first time this key is seen" });
  }
  assertPlainDataObject(existing, {
    invalidCode: "INVALID_POS_SETTLEMENT", unexpectedCode: "UNEXPECTED_POS_FIELD",
    allowedFields: ["key", "payloadFingerprint", "resultReference"],
    label: "existing idempotency record",
  });
  if (existing.key !== key) {
    return result({ decision: "proceed", key, reason: "different key" });
  }
  if (existing.payloadFingerprint === payloadFingerprint) {
    return result({
      decision: "replay-existing-result",
      key,
      resultReference: existing.resultReference ?? null,
      reason: "same key and payload: safe retry, do not post twice",
    });
  }
  return result({
    decision: "conflict-stop",
    key,
    reason: "same key with different payload: stop and investigate, never double-post",
  });
}
