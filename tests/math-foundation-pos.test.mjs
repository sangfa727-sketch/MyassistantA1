import test from "node:test";
import assert from "node:assert/strict";
import { calculatePosSale, reconcilePosTenders } from "../lib/math-foundation/pos.mjs";

test("POS sale calculates discounted tax-exclusive lines", () => {
  const result = calculatePosSale({ lines: [
    { lineId: "a", quantity: "2", unitPrice: "10", discountPercent: "10", taxRatePercent: "5", taxMode: "exclusive" }
  ] });
  assert.equal(result.grossSubtotal, "20");
  assert.equal(result.discountTotal, "2");
  assert.equal(result.netSubtotal, "18");
  assert.equal(result.taxTotal, "0.9");
  assert.equal(result.totalDue, "18.9");
});

test("POS sale extracts tax from tax-inclusive price", () => {
  const result = calculatePosSale({ lines: [
    { lineId: "b", quantity: "1", unitPrice: "105", discountPercent: "0", taxRatePercent: "5", taxMode: "inclusive" }
  ] });
  assert.equal(result.netSubtotal, "100");
  assert.equal(result.taxTotal, "5");
  assert.equal(result.totalDue, "105");
});

test("POS sale rounds at line level and aggregates mixed tax modes", () => {
  const result = calculatePosSale({ lines: [
    { lineId: "a", quantity: "1", unitPrice: "0.05", discountPercent: "0", taxRatePercent: "10", taxMode: "exclusive" },
    { lineId: "b", quantity: "1", unitPrice: "1.05", discountPercent: "0", taxRatePercent: "0", taxMode: "inclusive" }
  ] });
  assert.equal(result.totalDue, "1.11");
});

test("POS sale rejects duplicate ids, zero quantities and unknown fields", () => {
  const line = { lineId: "a", quantity: "1", unitPrice: "2", discountPercent: "0", taxRatePercent: "0", taxMode: "exclusive" };
  assert.throws(() => calculatePosSale({ lines: [line, line] }), { code: "INVALID_POS_LINE_ID" });
  assert.throws(() => calculatePosSale({ lines: [{ ...line, quantity: "0" }] }), { code: "ZERO_POS_QUANTITY" });
  assert.throws(() => calculatePosSale({ lines: [line], unexpected: true }), { code: "UNEXPECTED_POS_FIELD" });
});

test("POS sale rejects invalid discount and tax mode", () => {
  const line = { lineId: "a", quantity: "1", unitPrice: "2", discountPercent: "101", taxRatePercent: "0", taxMode: "exclusive" };
  assert.throws(() => calculatePosSale({ lines: [line] }), { code: "INVALID_POS_PERCENT" });
  assert.throws(() => calculatePosSale({ lines: [{ ...line, discountPercent: "0", taxMode: "unknown" }] }), { code: "INVALID_POS_TAX_MODE" });
});

test("POS tender reconciliation handles split payment, underpayment and change", () => {
  const paid = reconcilePosTenders({ totalDue: "18.90", tenders: [
    { tenderId: "cash-1", method: "cash", amount: "10" },
    { tenderId: "card-1", method: "card", amount: "8.90" }
  ] });
  assert.equal(paid.settlementStatus, "paid");
  assert.equal(paid.changeDue, "0");
  const short = reconcilePosTenders({ totalDue: "20", tenders: [{ tenderId: "cash", method: "cash", amount: "15" }] });
  assert.equal(short.settlementStatus, "underpaid");
  assert.equal(short.amountOutstanding, "5");
  const over = reconcilePosTenders({ totalDue: "20", tenders: [{ tenderId: "cash", method: "cash", amount: "25" }] });
  assert.equal(over.settlementStatus, "overpaid");
  assert.equal(over.changeDue, "5");
});

test("POS tender reconciliation rejects duplicate tender IDs and negative amounts", () => {
  assert.throws(() => reconcilePosTenders({ totalDue: "10", tenders: [
    { tenderId: "x", method: "cash", amount: "5" },
    { tenderId: "x", method: "card", amount: "5" }
  ] }), { code: "INVALID_POS_TENDER_ID" });
  assert.throws(() => reconcilePosTenders({ totalDue: "10", tenders: [{ tenderId: "x", method: "cash", amount: "-1" }] }), { code: "NEGATIVE_POS_VALUE" });
});
