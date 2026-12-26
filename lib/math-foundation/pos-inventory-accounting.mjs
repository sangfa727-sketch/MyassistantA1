import { Decimal, MathFoundationError } from "./decimal.mjs";
import { calculatePosSale, reconcilePosTenders } from "./pos.mjs";
import { calculateInventoryReconciliation } from "./inventory-reconciliation.mjs";
import { createJournalEntry } from "./accounting.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const safeCode = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(value);
const account = (value, field, expectedType) => {
  if (!plain(value)) fail("INVALID_POS_ACCOUNT_MAPPING", field + " must be a plain account mapping.");
  for (const key of Object.keys(value)) if (!["accountCode", "accountName", "accountType"].includes(key)) fail("UNEXPECTED_POS_ACCOUNT_FIELD", "Unexpected account field: " + key + ".");
  if (!safeCode(value.accountCode) || typeof value.accountName !== "string" || !value.accountName.trim() || value.accountName.length > 120 || value.accountType !== expectedType) {
    fail("INVALID_POS_ACCOUNT_MAPPING", field + " must provide a valid " + expectedType + " account.");
  }
  return Object.freeze({ accountCode: value.accountCode, accountName: value.accountName.trim(), accountType: expectedType });
};
const sum = values => values.reduce((total, value) => total.add(value), Decimal.from("0"));

/**
 * Deterministically coordinates one fully-paid POS sale with supplied inventory
 * cost layers and a balanced double-entry journal. It does not mutate stock,
 * move money, persist records, or provide idempotency/concurrency guarantees.
 */
export function calculatePosInventoryAccounting(input = {}) {
  if (!plain(input)) fail("INVALID_POS_INTEGRATION_INPUT", "Integration input must be a plain object.");
  const allowed = ["sale", "tenders", "inventoryItems", "accounts", "journal"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_POS_INTEGRATION_FIELD", "Unexpected integration field: " + key + ".");
  for (const key of allowed) if (!Object.hasOwn(input, key)) fail("MISSING_POS_INTEGRATION_FIELD", key + " is required.");

  const sale = calculatePosSale(input.sale);
  const tenderResult = reconcilePosTenders({ totalDue: sale.totalDue, tenders: input.tenders, currencyScale: sale.currencyScale });
  if (tenderResult.settlementStatus !== "paid") fail("POS_TENDER_NOT_SETTLED", "Only exactly paid sales can produce an accounting journal; underpayment and overpayment require separate settlement handling.");

  if (!Array.isArray(input.inventoryItems) || input.inventoryItems.length !== sale.lineCount) fail("POS_INVENTORY_LINE_MISMATCH", "Provide exactly one inventory costing record for each POS sale line.");
  for (let i = 0; i < input.inventoryItems.length; i += 1) if (!Object.hasOwn(input.inventoryItems, i)) fail("INVALID_POS_INVENTORY_ITEM", "Inventory item " + i + " is missing.");
  const saleLines = new Map(sale.lines.map(line => [line.lineId, line]));
  const seen = new Set();
  const inventoryResults = input.inventoryItems.map((item, index) => {
    if (!plain(item)) fail("INVALID_POS_INVENTORY_ITEM", "Inventory item " + index + " must be a plain object.");
    for (const key of Object.keys(item)) if (!["lineId", "method", "openingLayers", "receiptLayers"].includes(key)) fail("UNEXPECTED_POS_INVENTORY_FIELD", "Unexpected inventory item field: " + key + ".");
    if (typeof item.lineId !== "string" || !saleLines.has(item.lineId) || seen.has(item.lineId)) fail("POS_INVENTORY_LINE_MISMATCH", "Inventory line IDs must uniquely match POS sale lines.");
    seen.add(item.lineId);
    const line = saleLines.get(item.lineId);
    const reconciliation = calculateInventoryReconciliation({
      method: item.method,
      openingLayers: item.openingLayers,
      receiptLayers: item.receiptLayers,
      soldQuantity: line.quantity,
      currencyScale: sale.currencyScale
    });
    if (Decimal.from(reconciliation.soldQuantity).compare(line.quantity) !== 0 || !reconciliation.quantityReconciled || !reconciliation.valueReconciled) {
      fail("POS_INVENTORY_RECONCILIATION_FAILED", "Inventory quantity and value must reconcile for every sold line.");
    }
    return Object.freeze({ lineId: item.lineId, method: reconciliation.method, soldQuantity: reconciliation.soldQuantity, closingQuantity: reconciliation.closingQuantity, costOfGoodsSold: reconciliation.costOfGoodsSold, closingInventoryValue: reconciliation.closingInventoryValue, quantityReconciled: true, valueReconciled: true });
  });
  if (seen.size !== saleLines.size) fail("POS_INVENTORY_LINE_MISMATCH", "Every POS sale line must have exactly one inventory costing record.");

  const mappings = input.accounts;
  if (!plain(mappings)) fail("INVALID_POS_ACCOUNT_MAPPINGS", "accounts must be a plain object.");
  for (const key of Object.keys(mappings)) if (!["paymentAccounts", "revenue", "taxPayable", "cogs", "inventory"].includes(key)) fail("UNEXPECTED_POS_ACCOUNT_MAPPING", "Unexpected account mapping: " + key + ".");
  if (!plain(mappings.paymentAccounts)) fail("INVALID_POS_PAYMENT_ACCOUNT_MAPPINGS", "paymentAccounts must map each tender method to an asset account.");
  const paymentAccounts = new Map();
  for (const tender of tenderResult.tenders) {
    if (!Object.hasOwn(mappings.paymentAccounts, tender.method)) fail("MISSING_POS_PAYMENT_ACCOUNT", "No payment account is mapped for method: " + tender.method + ".");
    paymentAccounts.set(tender.method, account(mappings.paymentAccounts[tender.method], "paymentAccounts." + tender.method, "asset"));
  }
  const revenueAccount = account(mappings.revenue, "revenue", "revenue");
  const taxAccount = account(mappings.taxPayable, "taxPayable", "liability");
  const cogsAccount = account(mappings.cogs, "cogs", "expense");
  const inventoryAccount = account(mappings.inventory, "inventory", "asset");
  const accountMetadata = new Map();
  const registerAccount = mapped => {
    const prior = accountMetadata.get(mapped.accountCode);
    if (prior && (prior.accountName !== mapped.accountName || prior.accountType !== mapped.accountType)) {
      fail("POS_ACCOUNT_METADATA_CONFLICT", "An account code cannot have conflicting names or types within one POS journal.");
    }
    accountMetadata.set(mapped.accountCode, mapped);
  };
  for (const mapped of paymentAccounts.values()) registerAccount(mapped);
  for (const mapped of [revenueAccount, taxAccount, cogsAccount, inventoryAccount]) registerAccount(mapped);

  if (!plain(input.journal)) fail("INVALID_POS_JOURNAL_METADATA", "journal must be a plain object.");
  for (const key of Object.keys(input.journal)) if (!["entryId", "date", "description"].includes(key)) fail("UNEXPECTED_POS_JOURNAL_FIELD", "Unexpected journal metadata field: " + key + ".");
  const cogs = sum(inventoryResults.map(item => Decimal.from(item.costOfGoodsSold)));
  const lines = [];
  for (const tender of tenderResult.tenders) {
    if (Decimal.from(tender.amount).compare("0") > 0) {
      const mapped = paymentAccounts.get(tender.method);
      lines.push({ ...mapped, debit: tender.amount, credit: "0" });
    }
  }
  if (Decimal.from(sale.netSubtotal).compare("0") > 0) lines.push({ ...revenueAccount, debit: "0", credit: sale.netSubtotal });
  if (Decimal.from(sale.taxTotal).compare("0") > 0) lines.push({ ...taxAccount, debit: "0", credit: sale.taxTotal });
  if (cogs.compare("0") > 0) {
    lines.push({ ...cogsAccount, debit: cogs.toString(), credit: "0" });
    lines.push({ ...inventoryAccount, debit: "0", credit: cogs.toString() });
  }
  const journal = createJournalEntry({
    entryId: input.journal.entryId,
    date: input.journal.date,
    description: input.journal.description,
    lines
  });
  return Object.freeze({
    ok: true,
    sale,
    settlement: tenderResult,
    inventory: Object.freeze(inventoryResults),
    totalCostOfGoodsSold: cogs.toString(),
    journal,
    reconciled: Object.freeze({ saleToTenders: true, saleLinesToInventory: true, inventoryQuantity: true, inventoryValue: true, journalBalanced: journal.balanced }),
    trace: Object.freeze(["calculate-pos-sale", "reconcile-exact-tender-settlement", "cost-and-reconcile-each-inventory-sale-line", "map-sale-and-cogs-to-double-entry-journal", "verify-journal-debits-equal-credits"])
  });
}
