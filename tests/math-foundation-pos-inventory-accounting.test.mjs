import test from "node:test";
import assert from "node:assert/strict";
import { calculatePosInventoryAccounting } from "../lib/math-foundation/pos-inventory-accounting.mjs";

const base = () => ({
  sale: { currencyScale: 2, lines: [
    { lineId: "line-1", quantity: "2", unitPrice: "10", discountPercent: "0", taxRatePercent: "5", taxMode: "exclusive" }
  ] },
  tenders: [{ tenderId: "cash-1", method: "cash", amount: "21" }],
  inventoryItems: [{
    lineId: "line-1", method: "fifo",
    openingLayers: [{ id: "opening-1", quantity: "1", unitCost: "4" }],
    receiptLayers: [{ id: "receipt-1", quantity: "2", unitCost: "6" }]
  }],
  accounts: {
    paymentAccounts: { cash: { accountCode: "1000", accountName: "Cash", accountType: "asset" } },
    revenue: { accountCode: "4000", accountName: "Sales revenue", accountType: "revenue" },
    taxPayable: { accountCode: "2100", accountName: "Tax payable", accountType: "liability" },
    cogs: { accountCode: "5000", accountName: "Cost of goods sold", accountType: "expense" },
    inventory: { accountCode: "1200", accountName: "Inventory", accountType: "asset" }
  },
  journal: { entryId: "POS-JE-001", date: "2026-12-27", description: "POS sale POS-001" }
});

test("POS-to-inventory-to-accounting flow reconciles a paid FIFO sale", () => {
  const result = calculatePosInventoryAccounting(base());
  assert.equal(result.sale.totalDue, "21");
  assert.equal(result.settlement.settlementStatus, "paid");
  assert.equal(result.totalCostOfGoodsSold, "10");
  assert.equal(result.inventory[0].closingQuantity, "1");
  assert.equal(result.journal.totalDebits, "31");
  assert.equal(result.journal.totalCredits, "31");
  assert.equal(result.reconciled.journalBalanced, true);
  assert.deepEqual(result.journal.lines.map(line => [line.accountCode, line.debit, line.credit]), [
    ["1000", "21", "0"], ["4000", "0", "20"], ["2100", "0", "1"], ["5000", "10", "0"], ["1200", "0", "10"]
  ]);
});

test("weighted-average costing and split tenders produce one balanced journal", () => {
  const input = base();
  input.inventoryItems[0].method = "weighted-average";
  input.tenders = [
    { tenderId: "cash-1", method: "cash", amount: "10" },
    { tenderId: "card-1", method: "card", amount: "11" }
  ];
  input.accounts.paymentAccounts.card = { accountCode: "1010", accountName: "Card clearing", accountType: "asset" };
  const result = calculatePosInventoryAccounting(input);
  assert.equal(result.totalCostOfGoodsSold, "10.67");
  assert.equal(result.journal.balanced, true);
  assert.equal(result.journal.totalDebits, result.journal.totalCredits);
  assert.equal(result.journal.lines.filter(line => line.accountCode === "1010")[0].debit, "11");
});

test("rejects unsettled tender totals and insufficient costed stock", () => {
  const underpaid = base();
  underpaid.tenders[0].amount = "20";
  assert.throws(() => calculatePosInventoryAccounting(underpaid), { code: "POS_TENDER_NOT_SETTLED" });
  const insufficient = base();
  insufficient.inventoryItems[0].openingLayers[0].quantity = "0.5";
  insufficient.inventoryItems[0].receiptLayers[0].quantity = "0.5";
  assert.throws(() => calculatePosInventoryAccounting(insufficient), { code: "INSUFFICIENT_COSTED_STOCK" });
});

test("rejects line mismatches, missing payment account mappings and malformed journal metadata", () => {
  const mismatch = base();
  mismatch.inventoryItems[0].lineId = "other-line";
  assert.throws(() => calculatePosInventoryAccounting(mismatch), { code: "POS_INVENTORY_LINE_MISMATCH" });
  const missingAccount = base();
  delete missingAccount.accounts.paymentAccounts.cash;
  assert.throws(() => calculatePosInventoryAccounting(missingAccount), { code: "MISSING_POS_PAYMENT_ACCOUNT" });
  const badDate = base();
  badDate.journal.date = "2026-02-30";
  assert.throws(() => calculatePosInventoryAccounting(badDate), { code: "INVALID_JOURNAL_DATE" });
});

test("rejects unknown integration and account fields", () => {
  const unexpected = base();
  unexpected.extra = true;
  assert.throws(() => calculatePosInventoryAccounting(unexpected), { code: "UNEXPECTED_POS_INTEGRATION_FIELD" });
  const badAccount = base();
  badAccount.accounts.revenue.extra = true;
  assert.throws(() => calculatePosInventoryAccounting(badAccount), { code: "UNEXPECTED_POS_ACCOUNT_FIELD" });
});
