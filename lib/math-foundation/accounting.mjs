import { Decimal, MathFoundationError } from "./decimal.mjs";

export const ACCOUNT_TYPES = Object.freeze({
  asset: Object.freeze({ normalBalance: "debit" }),
  expense: Object.freeze({ normalBalance: "debit" }),
  liability: Object.freeze({ normalBalance: "credit" }),
  equity: Object.freeze({ normalBalance: "credit" }),
  revenue: Object.freeze({ normalBalance: "credit" })
});

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const isPlainObject = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function validateDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) fail("INVALID_JOURNAL_DATE", "Journal date must use YYYY-MM-DD.");
  const date = new Date(value + "T00:00:00.000Z");
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) fail("INVALID_JOURNAL_DATE", "Journal date must be a real calendar date.");
}

function parseAmount(value, field) {
  const amount = Decimal.from(value);
  if (amount.compare("0") < 0) fail("NEGATIVE_JOURNAL_AMOUNT", field + " cannot be negative.");
  return amount;
}

/** Validate and freeze a balanced, double-entry journal transaction. */
export function createJournalEntry(input = {}) {
  if (!isPlainObject(input)) fail("INVALID_JOURNAL_ENTRY", "Journal entry must be a plain object.");
  const allowedFields = new Set(["entryId", "date", "description", "lines"]);
  for (const key of Object.keys(input)) if (!allowedFields.has(key)) fail("UNEXPECTED_JOURNAL_FIELD", "Unexpected journal entry field: " + key + ".");
  for (const key of allowedFields) if (!Object.hasOwn(input, key)) fail("MISSING_JOURNAL_FIELD", "Missing journal entry field: " + key + ".");
  const { entryId, date, description, lines } = input;
  if (typeof entryId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(entryId)) fail("INVALID_JOURNAL_ID", "Journal entry ID must be 1-64 safe identifier characters.");
  validateDate(date);
  if (typeof description !== "string" || description.trim().length === 0 || description.length > 500) fail("INVALID_JOURNAL_DESCRIPTION", "Description must contain 1-500 characters.");
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 500) fail("INVALID_JOURNAL_LINES", "A journal entry must contain 2-500 lines.");
  for (let index = 0; index < lines.length; index += 1) {
    if (!Object.hasOwn(lines, index)) fail("INVALID_JOURNAL_LINE", "Journal line " + index + " is missing.");
  }

  let totalDebits = Decimal.from("0");
  let totalCredits = Decimal.from("0");
  const normalizedLines = lines.map((line, index) => {
    if (!isPlainObject(line)) fail("INVALID_JOURNAL_LINE", "Journal line " + index + " must be a plain object.");
    const allowed = new Set(["accountCode", "accountName", "accountType", "debit", "credit"]);
    for (const key of Object.keys(line)) if (!allowed.has(key)) fail("UNEXPECTED_JOURNAL_FIELD", "Unexpected journal line field: " + key + ".");
    for (const key of allowed) if (!Object.hasOwn(line, key)) fail("MISSING_JOURNAL_FIELD", "Missing journal line field: " + key + ".");
    if (typeof line.accountCode !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(line.accountCode)) fail("INVALID_ACCOUNT_CODE", "Account code must be 1-32 safe identifier characters.");
    if (typeof line.accountName !== "string" || line.accountName.trim().length === 0 || line.accountName.length > 120) fail("INVALID_ACCOUNT_NAME", "Account name must contain 1-120 characters.");
    if (!Object.hasOwn(ACCOUNT_TYPES, line.accountType)) fail("INVALID_ACCOUNT_TYPE", "Unsupported account type.");
    const debit = parseAmount(line.debit, "Debit");
    const credit = parseAmount(line.credit, "Credit");
    const hasDebit = debit.compare("0") > 0;
    const hasCredit = credit.compare("0") > 0;
    if (hasDebit === hasCredit) fail("INVALID_JOURNAL_SIDE", "Each journal line must have exactly one positive debit or credit amount.");
    totalDebits = totalDebits.add(debit);
    totalCredits = totalCredits.add(credit);
    return Object.freeze({ accountCode: line.accountCode, accountName: line.accountName.trim(), accountType: line.accountType, debit: debit.toString(), credit: credit.toString() });
  });

  if (totalDebits.compare(totalCredits) !== 0) fail("UNBALANCED_JOURNAL_ENTRY", "Total debits must equal total credits exactly.");
  return Object.freeze({
    entryId, date, description: description.trim(),
    lines: Object.freeze(normalizedLines),
    totalDebits: totalDebits.toString(),
    totalCredits: totalCredits.toString(),
    balanced: true,
    provenance: "A1 Math Foundation accounting transaction core v1"
  });
}

function normalizeEntries(entries) {
  if (!Array.isArray(entries) || entries.length > 100000) fail("INVALID_JOURNAL_ENTRIES", "Journal entries must be an array containing at most 100,000 entries.");
  for (let index = 0; index < entries.length; index += 1) {
    if (!Object.hasOwn(entries, index)) fail("INVALID_JOURNAL_ENTRY", "Journal entry " + index + " is missing.");
  }
  const ids = new Set();
  return entries.map(entry => {
    if (!isPlainObject(entry)) fail("INVALID_JOURNAL_ENTRY", "Each journal entry must be a plain object.");
    const normalized = createJournalEntry({ entryId: entry.entryId, date: entry.date, description: entry.description, lines: entry.lines });
    if (ids.has(normalized.entryId)) fail("DUPLICATE_JOURNAL_ID", "Journal entry IDs must be unique.");
    ids.add(normalized.entryId);
    return normalized;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.entryId.localeCompare(b.entryId));
}

/** Build account-level movements and running balances from validated journal entries. */
export function buildGeneralLedger({ entries } = {}) {
  const journals = normalizeEntries(entries);
  const accounts = new Map();
  for (const entry of journals) {
    for (const line of entry.lines) {
      let account = accounts.get(line.accountCode);
      if (!account) {
        account = { accountCode: line.accountCode, accountName: line.accountName, accountType: line.accountType, totalDebits: Decimal.from("0"), totalCredits: Decimal.from("0"), movements: [] };
        accounts.set(line.accountCode, account);
      } else if (account.accountName !== line.accountName || account.accountType !== line.accountType) {
        fail("ACCOUNT_METADATA_CONFLICT", "An account code cannot change its name or type within a ledger.");
      }
      const debit = Decimal.from(line.debit);
      const credit = Decimal.from(line.credit);
      account.totalDebits = account.totalDebits.add(debit);
      account.totalCredits = account.totalCredits.add(credit);
      account.movements.push(Object.freeze({ entryId: entry.entryId, date: entry.date, description: entry.description, debit: line.debit, credit: line.credit }));
    }
  }

  const result = [...accounts.values()].sort((a, b) => a.accountCode.localeCompare(b.accountCode)).map(account => {
    const debitNormal = ACCOUNT_TYPES[account.accountType].normalBalance === "debit";
    const signedBalance = debitNormal ? account.totalDebits.subtract(account.totalCredits) : account.totalCredits.subtract(account.totalDebits);
    return Object.freeze({
      accountCode: account.accountCode, accountName: account.accountName, accountType: account.accountType,
      normalBalance: debitNormal ? "debit" : "credit",
      totalDebits: account.totalDebits.toString(), totalCredits: account.totalCredits.toString(),
      balanceSide: signedBalance.compare("0") < 0 ? (debitNormal ? "credit" : "debit") : (debitNormal ? "debit" : "credit"),
      balance: signedBalance.compare("0") < 0 ? signedBalance.multiply("-1").toString() : signedBalance.toString(),
      movements: Object.freeze(account.movements)
    });
  });
  return Object.freeze({ ok: true, entries: journals.length, accounts: Object.freeze(result), trace: Object.freeze(["validate-journal-entries", "sort-by-date-and-id", "aggregate-account-movements", "compute-normal-side-balances"]) });
}

/** Produce a debit/credit trial balance from a general ledger. */
export function buildTrialBalance({ entries } = {}) {
  const ledger = buildGeneralLedger({ entries });
  let debitBalances = Decimal.from("0");
  let creditBalances = Decimal.from("0");
  const rows = ledger.accounts.map(account => {
    const amount = Decimal.from(account.balance);
    const debit = account.balance !== "0" && account.balanceSide === "debit" ? amount : Decimal.from("0");
    const credit = account.balance !== "0" && account.balanceSide === "credit" ? amount : Decimal.from("0");
    debitBalances = debitBalances.add(debit);
    creditBalances = creditBalances.add(credit);
    return Object.freeze({ accountCode: account.accountCode, accountName: account.accountName, accountType: account.accountType, debit: debit.toString(), credit: credit.toString() });
  });
  const difference = debitBalances.subtract(creditBalances);
  return Object.freeze({
    ok: true, rows: Object.freeze(rows),
    totalDebits: debitBalances.toString(), totalCredits: creditBalances.toString(),
    difference: difference.toString(), balanced: difference.compare("0") === 0,
    sourceEntries: ledger.entries,
    trace: Object.freeze(["build-general-ledger", "classify-normal-balances", "aggregate-trial-balance", "verify-debit-credit-equality"])
  });
}
