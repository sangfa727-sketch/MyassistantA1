import test from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT_TYPES, createJournalEntry, buildGeneralLedger, buildTrialBalance } from "../lib/math-foundation/accounting.mjs";

const journalInput = () => ({
  entryId: "JE-001", date: "2026-12-01", description: "Owner funds business",
  lines: [
    { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "1000.00", credit: "0" },
    { accountCode: "3000", accountName: "Owner capital", accountType: "equity", debit: "0", credit: "1000.00" }
  ]
});
const journal = () => createJournalEntry(journalInput());

test("account types expose standard normal-balance classifications", () => {
  assert.deepEqual(Object.keys(ACCOUNT_TYPES).sort(), ["asset", "equity", "expense", "liability", "revenue"]);
  assert.equal(ACCOUNT_TYPES.asset.normalBalance, "debit");
  assert.equal(ACCOUNT_TYPES.revenue.normalBalance, "credit");
});

test("journal entry validates and freezes exact balanced debit-credit lines", () => {
  const entry = journal();
  assert.equal(entry.balanced, true);
  assert.equal(entry.totalDebits, "1000");
  assert.equal(entry.totalCredits, "1000");
  assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.lines));
  assert.throws(() => createJournalEntry({ ...journalInput(), entryId: "JE-2", lines: [
    { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "10.001", credit: "0" },
    { accountCode: "3000", accountName: "Capital", accountType: "equity", debit: "0", credit: "10" }
  ] }), { code: "UNBALANCED_JOURNAL_ENTRY" });
});

test("journal entry rejects invalid dates, one-sided entries, sparse lines and unknown fields", () => {
  assert.throws(() => createJournalEntry({ ...journalInput(), entryId: "JE-2", date: "2026-02-30" }), { code: "INVALID_JOURNAL_DATE" });
  assert.throws(() => createJournalEntry({ ...journalInput(), entryId: "JE-2", lines: new Array(2) }), { code: "INVALID_JOURNAL_LINE" });
  assert.throws(() => createJournalEntry({ entryId: "JE-2", date: "2026-12-01", description: "bad", lines: [
    { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "0", credit: "0" },
    { accountCode: "3000", accountName: "Capital", accountType: "equity", debit: "0", credit: "0" }
  ] }), { code: "INVALID_JOURNAL_SIDE" });
  assert.throws(() => createJournalEntry({ entryId: "JE-2", date: "2026-12-01", description: "bad", lines: journal().lines, unexpected: true }), { code: "UNEXPECTED_JOURNAL_FIELD" });
});

test("general ledger aggregates normal-side balances and deterministic movements", () => {
  const first = journal();
  const second = createJournalEntry({
    entryId: "JE-002", date: "2026-12-02", description: "Buy supplies",
    lines: [
      { accountCode: "5100", accountName: "Supplies expense", accountType: "expense", debit: "120", credit: "0" },
      { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "0", credit: "120" }
    ]
  });
  const ledger = buildGeneralLedger({ entries: [second, first] });
  const cash = ledger.accounts.find(account => account.accountCode === "1000");
  assert.equal(cash.totalDebits, "1000");
  assert.equal(cash.totalCredits, "120");
  assert.equal(cash.balanceSide, "debit");
  assert.equal(cash.balance, "880");
  assert.deepEqual(cash.movements.map(item => item.entryId), ["JE-001", "JE-002"]);
});

test("trial balance classifies debit and credit normal balances and balances", () => {
  const first = journal();
  const second = createJournalEntry({
    entryId: "JE-002", date: "2026-12-02", description: "Earn service revenue",
    lines: [
      { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "250", credit: "0" },
      { accountCode: "4000", accountName: "Service revenue", accountType: "revenue", debit: "0", credit: "250" }
    ]
  });
  const result = buildTrialBalance({ entries: [first, second] });
  assert.equal(result.totalDebits, "1250");
  assert.equal(result.totalCredits, "1250");
  assert.equal(result.difference, "0");
  assert.equal(result.balanced, true);
});

test("ledger rejects sparse entry arrays, duplicate journal IDs and conflicting account metadata", () => {
  const entry = journal();
  assert.throws(() => buildGeneralLedger({ entries: new Array(1) }), { code: "INVALID_JOURNAL_ENTRY" });
  assert.throws(() => buildGeneralLedger({ entries: [entry, entry] }), { code: "DUPLICATE_JOURNAL_ID" });
  const conflicting = createJournalEntry({
    entryId: "JE-003", date: "2026-12-03", description: "Bad metadata",
    lines: [
      { accountCode: "1000", accountName: "Bank", accountType: "asset", debit: "1", credit: "0" },
      { accountCode: "3001", accountName: "Capital", accountType: "equity", debit: "0", credit: "1" }
    ]
  });
  assert.throws(() => buildGeneralLedger({ entries: [entry, conflicting] }), { code: "ACCOUNT_METADATA_CONFLICT" });
});

test("all ledger outputs remain decimal-exact for sub-cent amounts", () => {
  const entry = createJournalEntry({
    entryId: "JE-004", date: "2026-12-04", description: "Precision case",
    lines: [
      { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "0.004", credit: "0" },
      { accountCode: "3000", accountName: "Owner capital", accountType: "equity", debit: "0", credit: "0.004" }
    ]
  });
  const result = buildTrialBalance({ entries: [entry] });
  assert.equal(result.totalDebits, "0.004");
  assert.equal(result.totalCredits, "0.004");
  assert.equal(result.balanced, true);
});


test("journal and ledger boundaries reject getters without executing them", () => {
  let getterCalls = 0;
  const hostileEntry = journalInput();
  Object.defineProperty(hostileEntry, "description", { enumerable: true, get() { getterCalls += 1; return "hostile"; } });
  assert.throws(() => createJournalEntry(hostileEntry), { code: "INVALID_JOURNAL_ENTRY" });
  assert.equal(getterCalls, 0);

  const hostileLine = { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "1", credit: "0" };
  Object.defineProperty(hostileLine, "debit", { enumerable: true, get() { getterCalls += 1; return "1"; } });
  assert.throws(() => createJournalEntry({ ...journalInput(), entryId: "JE-HOSTILE", lines: [hostileLine, {
    accountCode: "3000", accountName: "Capital", accountType: "equity", debit: "0", credit: "1"
  }] }), { code: "INVALID_JOURNAL_LINE" });
  assert.equal(getterCalls, 0);

  const hostileLedgerInput = {};
  Object.defineProperty(hostileLedgerInput, "entries", { enumerable: true, get() { getterCalls += 1; return []; } });
  assert.throws(() => buildGeneralLedger(hostileLedgerInput), { code: "INVALID_JOURNAL_ENTRIES" });
  assert.equal(getterCalls, 0);
});

test("journal and ledger boundaries reject symbol, hidden, and accessor array properties", () => {
  const withSymbol = journalInput();
  withSymbol[Symbol("hidden")] = true;
  assert.throws(() => createJournalEntry(withSymbol), { code: "INVALID_JOURNAL_ENTRY" });

  const withHidden = journalInput();
  Object.defineProperty(withHidden, "hidden", { value: true, enumerable: false });
  assert.throws(() => createJournalEntry(withHidden), { code: "INVALID_JOURNAL_ENTRY" });

  const lines = journalInput().lines;
  Object.defineProperty(lines, "0", { enumerable: true, get() { throw new Error("must not execute"); } });
  assert.throws(() => createJournalEntry({ ...journalInput(), lines }), { code: "INVALID_JOURNAL_LINE" });

  const entries = [journal()];
  Object.defineProperty(entries, "extra", { value: true, enumerable: true });
  assert.throws(() => buildGeneralLedger({ entries }), { code: "INVALID_JOURNAL_ENTRIES" });
});
