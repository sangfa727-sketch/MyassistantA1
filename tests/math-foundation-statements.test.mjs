import test from "node:test";
import assert from "node:assert/strict";
import { createJournalEntry } from "../lib/math-foundation/accounting.mjs";
import { buildIncomeStatement, buildCashFlowStatement } from "../lib/math-foundation/statements.mjs";

const entry = (entryId, date, description, lines) => createJournalEntry({ entryId, date, description, lines });
const cash = (debit, credit) => ({ accountCode: "1000", accountName: "Cash", accountType: "asset", debit, credit });
const capital = amount => ({ accountCode: "3000", accountName: "Owner capital", accountType: "equity", debit: "0", credit: amount });

test("income statement aggregates accrual revenue, expenses and net income for an inclusive period", () => {
  const entries = [
    entry("JE-1", "2026-12-01", "Service income", [cash("500", "0"), { accountCode: "4000", accountName: "Service revenue", accountType: "revenue", debit: "0", credit: "500" }]),
    entry("JE-2", "2026-12-02", "Rent", [{ accountCode: "6000", accountName: "Rent expense", accountType: "expense", debit: "100", credit: "0" }, cash("0", "100")]),
    entry("JE-3", "2026-12-31", "Capital contribution", [cash("50", "0"), capital("50")]),
    entry("JE-4", "2027-01-01", "Outside period", [cash("200", "0"), { accountCode: "4000", accountName: "Service revenue", accountType: "revenue", debit: "0", credit: "200" }])
  ];
  const result = buildIncomeStatement({ entries, periodStart: "2026-12-01", periodEnd: "2026-12-31" });
  assert.equal(result.totalRevenue, "500");
  assert.equal(result.totalExpenses, "100");
  assert.equal(result.netIncome, "400");
  assert.equal(result.sourceEntries, 3);
});

test("income statement preserves contra-revenue and contra-expense signs", () => {
  const entries = [
    entry("JE-1", "2026-12-01", "Sale", [cash("100", "0"), { accountCode: "4000", accountName: "Sales", accountType: "revenue", debit: "0", credit: "100" }]),
    entry("JE-2", "2026-12-02", "Refund", [{ accountCode: "4000", accountName: "Sales", accountType: "revenue", debit: "20", credit: "0" }, cash("0", "20")])
  ];
  const result = buildIncomeStatement({ entries, periodStart: "2026-12-01", periodEnd: "2026-12-31" });
  assert.equal(result.totalRevenue, "80");
});

test("cash flow statement explicitly classifies operating, investing and financing cash movements", () => {
  const entries = [
    entry("JE-1", "2026-12-01", "Customer receipt", [cash("500", "0"), { accountCode: "4000", accountName: "Revenue", accountType: "revenue", debit: "0", credit: "500" }]),
    entry("JE-2", "2026-12-02", "Equipment purchase", [{ accountCode: "1500", accountName: "Equipment", accountType: "asset", debit: "200", credit: "0" }, cash("0", "200")]),
    entry("JE-3", "2026-12-03", "Loan proceeds", [cash("300", "0"), { accountCode: "2500", accountName: "Loan payable", accountType: "liability", debit: "0", credit: "300" }])
  ];
  const result = buildCashFlowStatement({
    entries, periodStart: "2026-12-01", periodEnd: "2026-12-31", openingCash: "100",
    cashAccountCodes: ["1000"],
    activityByAccount: { "4000": "operating", "1500": "investing", "2500": "financing" }
  });
  assert.equal(result.operating, "500");
  assert.equal(result.investing, "-200");
  assert.equal(result.financing, "300");
  assert.equal(result.netChange, "600");
  assert.equal(result.closingCash, "700");
});

test("cash flow rejects missing, ambiguous and cash-account activity mappings", () => {
  const entries = [entry("JE-1", "2026-12-01", "Receipt", [cash("10", "0"), { accountCode: "4000", accountName: "Revenue", accountType: "revenue", debit: "0", credit: "10" }])];
  const base = { entries, periodStart: "2026-12-01", periodEnd: "2026-12-31", openingCash: "0", cashAccountCodes: ["1000"] };
  assert.throws(() => buildCashFlowStatement({ ...base, activityByAccount: {} }), { code: "UNCLASSIFIED_CASH_FLOW" });
  const extraMapping = buildCashFlowStatement({ ...base, activityByAccount: { "4000": "operating", "4001": "investing" } });
  assert.equal(extraMapping.operating, "10");
  assert.equal(extraMapping.investing, "0");
  assert.throws(() => buildCashFlowStatement({ ...base, activityByAccount: { "1000": "operating" } }), { code: "INVALID_ACTIVITY_MAPPING" });
  const inheritedKeyEntry = [entry("JE-2", "2026-12-01", "Prototype key", [cash("10", "0"), { accountCode: "toString", accountName: "Revenue", accountType: "revenue", debit: "0", credit: "10" }])];
  assert.throws(() => buildCashFlowStatement({ ...base, entries: inheritedKeyEntry, activityByAccount: {} }), { code: "UNCLASSIFIED_CASH_FLOW" });
});

test("statement builders reject invalid periods and sparse journals", () => {
  assert.throws(() => buildIncomeStatement({ entries: [], periodStart: "2026-02-30", periodEnd: "2026-03-01" }), { code: "INVALID_STATEMENT_PERIOD" });
  assert.throws(() => buildIncomeStatement({ entries: new Array(1), periodStart: "2026-01-01", periodEnd: "2026-12-31" }), { code: "INVALID_JOURNAL_ENTRY" });
  assert.throws(() => buildCashFlowStatement({ entries: [], periodStart: "2026-12-31", periodEnd: "2026-01-01", openingCash: "0", cashAccountCodes: ["1000"], activityByAccount: {} }), { code: "INVALID_STATEMENT_PERIOD" });
});

test("statement arithmetic remains exact below currency minor-unit precision", () => {
  const entries = [entry("JE-1", "2026-12-01", "Micro receipt", [cash("0.004", "0"), { accountCode: "4000", accountName: "Revenue", accountType: "revenue", debit: "0", credit: "0.004" }])];
  const income = buildIncomeStatement({ entries, periodStart: "2026-12-01", periodEnd: "2026-12-31" });
  const flow = buildCashFlowStatement({ entries, periodStart: "2026-12-01", periodEnd: "2026-12-31", openingCash: "0", cashAccountCodes: ["1000"], activityByAccount: { "4000": "operating" } });
  assert.equal(income.netIncome, "0.004");
  assert.equal(flow.closingCash, "0.004");
});

test("statement builders reject hostile top-level getters without executing them", () => {
  let executed = false;
  const income = { periodStart: "2026-12-01", periodEnd: "2026-12-31" };
  Object.defineProperty(income, "entries", { enumerable: true, get() { executed = true; return []; } });
  assert.throws(() => buildIncomeStatement(income), { code: "INVALID_STATEMENT_INPUT" });
  const flow = { entries: [], periodStart: "2026-12-01", periodEnd: "2026-12-31", openingCash: "0", cashAccountCodes: ["1000"] };
  Object.defineProperty(flow, "activityByAccount", { enumerable: true, get() { executed = true; return {}; } });
  assert.throws(() => buildCashFlowStatement(flow), { code: "INVALID_STATEMENT_INPUT" });
  assert.equal(executed, false);
});

test("statement builders reject symbols, hidden fields and unknown top-level fields", () => {
  const income = { entries: [], periodStart: "2026-12-01", periodEnd: "2026-12-31", extra: true };
  assert.throws(() => buildIncomeStatement(income), { code: "UNEXPECTED_STATEMENT_INPUT" });
  const symbolic = { entries: [], periodStart: "2026-12-01", periodEnd: "2026-12-31" };
  symbolic[Symbol("hidden")] = true;
  assert.throws(() => buildIncomeStatement(symbolic), { code: "INVALID_STATEMENT_INPUT" });
  const hidden = { entries: [], periodStart: "2026-12-01", periodEnd: "2026-12-31" };
  Object.defineProperty(hidden, "hidden", { value: true });
  assert.throws(() => buildIncomeStatement(hidden), { code: "INVALID_STATEMENT_INPUT" });
});

test("statement journal collections and entries reject accessors and custom properties", () => {
  const hostileEntry = {};
  Object.defineProperty(hostileEntry, "date", { enumerable: true, get() { throw new Error("must not execute"); } });
  assert.throws(() => buildIncomeStatement({ entries: [hostileEntry], periodStart: "2026-12-01", periodEnd: "2026-12-31" }), { code: "INVALID_JOURNAL_ENTRY" });
  const entries = [];
  Object.defineProperty(entries, "extra", { value: true });
  assert.throws(() => buildIncomeStatement({ entries, periodStart: "2026-12-01", periodEnd: "2026-12-31" }), { code: "INVALID_JOURNAL_ENTRIES" });
});

test("cash flow mappings and cash account arrays reject hostile properties", () => {
  const base = { entries: [], periodStart: "2026-12-01", periodEnd: "2026-12-31", openingCash: "0", cashAccountCodes: ["1000"], activityByAccount: {} };
  const mapping = {};
  Object.defineProperty(mapping, "4000", { enumerable: true, get() { throw new Error("must not execute"); } });
  assert.throws(() => buildCashFlowStatement({ ...base, activityByAccount: mapping }), { code: "INVALID_ACTIVITY_MAPPING" });
  const symbolic = { "4000": "operating" };
  symbolic[Symbol("mapping")] = "investing";
  assert.throws(() => buildCashFlowStatement({ ...base, activityByAccount: symbolic }), { code: "INVALID_ACTIVITY_MAPPING" });
  assert.throws(() => buildCashFlowStatement({ ...base, activityByAccount: undefined }), { code: "INVALID_ACTIVITY_MAPPING" });
  const cashCodes = ["1000"];
  Object.defineProperty(cashCodes, "extra", { value: "2000" });
  assert.throws(() => buildCashFlowStatement({ ...base, cashAccountCodes: cashCodes }), { code: "INVALID_CASH_ACCOUNTS" });
});
