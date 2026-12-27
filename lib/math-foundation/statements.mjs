import { Decimal, MathFoundationError } from "./decimal.mjs";
import { createJournalEntry, buildGeneralLedger } from "./accounting.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const ACTIVITIES = new Set(["operating", "investing", "financing"]);
const DATE_PATTERN = /^\\d{4}-\\d{2}-\\d{2}$/;

function validateDate(value, field) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) fail("INVALID_STATEMENT_PERIOD", field + " must use YYYY-MM-DD.");
  const date = new Date(value + "T00:00:00.000Z");
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) fail("INVALID_STATEMENT_PERIOD", field + " must be a real calendar date.");
  }

function normalizePeriod({ periodStart, periodEnd } = {}) {
  validateDate(periodStart, "periodStart");
  validateDate(periodEnd, "periodEnd");
  if (periodStart > periodEnd) fail("INVALID_STATEMENT_PERIOD", "periodStart must not be after periodEnd.");
  return { periodStart, periodEnd };
}

function periodLedger(entries, period) {
  if (!Array.isArray(entries) || entries.length > 100000) fail("INVALID_JOURNAL_ENTRIES", "Entries must be an array containing at most 100,000 journals.");
  for (let index = 0; index < entries.length; index += 1) {
    if (!Object.hasOwn(entries, index)) fail("INVALID_JOURNAL_ENTRY", "Journal entry " + index + " is missing.");
  }
  assertDenseDataArray(entries, { invalidCode: "INVALID_JOURNAL_ENTRIES", label: "Journal entries", maxLength: 100000 });
  const normalized = entries.map(entry => {
    assertPlainDataObject(entry, { invalidCode: "INVALID_JOURNAL_ENTRY", unexpectedCode: "INVALID_JOURNAL_ENTRY", allowedFields: ["entryId", "date", "description", "lines", "totalDebits", "totalCredits", "balanced", "provenance"], label: "Journal entry" });
    return createJournalEntry({ entryId: entry.entryId, date: entry.date, description: entry.description, lines: entry.lines });
  }).filter(entry => entry.date >= period.periodStart && entry.date <= period.periodEnd);
  return { journals: normalized, ledger: buildGeneralLedger({ entries: normalized }) };
}

function sum(values) {
  return values.reduce((total, value) => total.add(value), Decimal.from("0"));
}

function accountSignedBalance(account, normalSide) {
  const amount = Decimal.from(account.balance);
  return account.balanceSide === normalSide ? amount : amount.multiply("-1");
}

/** Build an accrual-basis income statement from validated journal entries. */
export function buildIncomeStatement(input = {}) {
  assertPlainDataObject(input, { invalidCode: "INVALID_STATEMENT_INPUT", unexpectedCode: "UNEXPECTED_STATEMENT_INPUT", allowedFields: ["entries", "periodStart", "periodEnd"], label: "Income statement input" });
  const { entries, periodStart, periodEnd } = input;
  const period = normalizePeriod({ periodStart, periodEnd });
  const { journals, ledger } = periodLedger(entries, period);
  const revenueRows = ledger.accounts.filter(account => account.accountType === "revenue").map(account => Object.freeze({
    accountCode: account.accountCode, accountName: account.accountName,
    amount: accountSignedBalance(account, "credit").toString()
  }));
  const expenseRows = ledger.accounts.filter(account => account.accountType === "expense").map(account => Object.freeze({
    accountCode: account.accountCode, accountName: account.accountName,
    amount: accountSignedBalance(account, "debit").toString()
  }));
  const totalRevenue = sum(revenueRows.map(row => Decimal.from(row.amount)));
  const totalExpenses = sum(expenseRows.map(row => Decimal.from(row.amount)));
  const netIncome = totalRevenue.subtract(totalExpenses);
  return Object.freeze({
    ok: true, basis: "accrual", periodStart: period.periodStart, periodEnd: period.periodEnd,
    revenue: Object.freeze(revenueRows), totalRevenue: totalRevenue.toString(),
    expenses: Object.freeze(expenseRows), totalExpenses: totalExpenses.toString(),
    netIncome: netIncome.toString(), sourceEntries: journals.length,
    trace: Object.freeze(["validate-period", "validate-journal-entries", "filter-period", "aggregate-revenue-and-expenses", "compute-net-income"])
  });
}

/**
 * Build a classified cash-flow statement. Every non-cash account in a cash
 * movement must be explicitly mapped to one activity; ambiguous transactions
 * are rejected instead of guessed.
 */
export function buildCashFlowStatement(input = {}) {
  assertPlainDataObject(input, { invalidCode: "INVALID_STATEMENT_INPUT", unexpectedCode: "UNEXPECTED_STATEMENT_INPUT", allowedFields: ["entries", "periodStart", "periodEnd", "openingCash", "cashAccountCodes", "activityByAccount"], label: "Cash flow statement input" });
  const { entries, periodStart, periodEnd, openingCash, cashAccountCodes, activityByAccount } = input;
  const period = normalizePeriod({ periodStart, periodEnd });
  const opening = Decimal.from(openingCash);
  if (opening.compare("0") < 0) fail("INVALID_OPENING_CASH", "Opening cash cannot be negative.");
  if (!Array.isArray(cashAccountCodes) || cashAccountCodes.length === 0 || cashAccountCodes.length > 1000) fail("INVALID_CASH_ACCOUNTS", "Provide 1-1,000 cash account codes.");
  assertDenseDataArray(cashAccountCodes, { invalidCode: "INVALID_CASH_ACCOUNTS", label: "Cash account codes", maxLength: 1000 });
  const cashCodes = new Set();
  for (let index = 0; index < cashAccountCodes.length; index += 1) {
    const code = cashAccountCodes[index];
    if (typeof code !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(code) || cashCodes.has(code)) fail("INVALID_CASH_ACCOUNTS", "Cash account codes must be unique valid account codes.");
    cashCodes.add(code);
  }
  assertPlainDataObject(activityByAccount, { invalidCode: "INVALID_ACTIVITY_MAPPING", unexpectedCode: "INVALID_ACTIVITY_MAPPING", allowedFields: activityByAccount !== null && typeof activityByAccount === "object" ? Object.keys(activityByAccount) : [], label: "Activity mapping" });
  for (const [code, activity] of Object.entries(activityByAccount)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(code) || cashCodes.has(code) || !ACTIVITIES.has(activity)) fail("INVALID_ACTIVITY_MAPPING", "Each non-cash account must map to operating, investing, or financing.");
  }

  const { journals } = periodLedger(entries, period);
  const totals = { operating: Decimal.from("0"), investing: Decimal.from("0"), financing: Decimal.from("0") };
  let netChange = Decimal.from("0");
  for (const journal of journals) {
    const cashLines = journal.lines.filter(line => cashCodes.has(line.accountCode));
    if (cashLines.length === 0) continue;
    const nonCashLines = journal.lines.filter(line => !cashCodes.has(line.accountCode));
    const cashDelta = sum(cashLines.map(line => Decimal.from(line.debit).subtract(line.credit)));
    if (cashDelta.compare("0") === 0) continue;
    if (nonCashLines.length === 0) fail("UNCLASSIFIED_CASH_FLOW", "Cash movement must have at least one non-cash counterpart account.");
    const activities = new Set(nonCashLines.map(line => Object.hasOwn(activityByAccount, line.accountCode) ? activityByAccount[line.accountCode] : undefined));
    if (activities.has(undefined) || activities.size !== 1) fail("UNCLASSIFIED_CASH_FLOW", "All non-cash counterpart accounts must have one explicit, consistent activity classification.");
    const activity = [...activities][0];
    totals[activity] = totals[activity].add(cashDelta);
    netChange = netChange.add(cashDelta);
  }
  const closingCash = opening.add(netChange);
  return Object.freeze({
    ok: true, method: "direct-classified", periodStart: period.periodStart, periodEnd: period.periodEnd,
    operating: totals.operating.toString(), investing: totals.investing.toString(), financing: totals.financing.toString(),
    netChange: netChange.toString(), openingCash: opening.toString(), closingCash: closingCash.toString(),
    sourceEntries: journals.length,
    trace: Object.freeze(["validate-period-and-mappings", "validate-journal-entries", "filter-period", "classify-cash-movements", "reconcile-opening-to-closing-cash"])
  });
}
