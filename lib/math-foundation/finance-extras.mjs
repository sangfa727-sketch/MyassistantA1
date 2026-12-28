import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function nonNegative(value, name) {
  const amount = Decimal.from(value);
  if (amount.compare("0") < 0) fail("INVALID_FINANCE_INPUT", name + " cannot be negative.");
  return amount;
}
function money(value, scale = 0) {
  return roundDecimal(value, scale, "half-away-from-zero");
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}

/** Straight-line and declining-balance depreciation schedules. */
export function calculateDepreciation(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
    allowedFields: ["cost", "salvageValue", "usefulLifePeriods", "method", "decliningRatePercent", "currencyScale"],
    label: "depreciation input",
  });
  const { cost, salvageValue = 0, usefulLifePeriods, method = "straight-line", decliningRatePercent, currencyScale = 0 } = input;
  const assetCost = nonNegative(cost, "cost");
  const salvage = nonNegative(salvageValue, "salvageValue");
  if (salvage.compare(assetCost) > 0) fail("INVALID_FINANCE_INPUT", "salvageValue cannot exceed cost.");
  if (!Number.isInteger(usefulLifePeriods) || usefulLifePeriods < 1 || usefulLifePeriods > 600) {
    fail("INVALID_FINANCE_INPUT", "usefulLifePeriods must be an integer from 1 to 600.");
  }
  if (!["straight-line", "declining-balance"].includes(method)) fail("INVALID_FINANCE_INPUT", "method must be straight-line or declining-balance.");

  const schedule = [];
  let bookValue = assetCost;
  let accumulated = Decimal.from("0");
  const straightAmount = assetCost.subtract(salvage).divide(String(usefulLifePeriods), 12).value;
  let rate = null;
  if (method === "declining-balance") {
    rate = decliningRatePercent !== undefined
      ? nonNegative(decliningRatePercent, "decliningRatePercent").divide("100", 12).value
      : Decimal.from("2").divide(String(usefulLifePeriods), 12).value; // double-declining default
  }
  for (let period = 1; period <= usefulLifePeriods; period += 1) {
    let expense;
    if (period === usefulLifePeriods) {
      expense = bookValue.subtract(salvage); // final period lands exactly on salvage
    } else if (method === "straight-line") {
      expense = money(straightAmount, currencyScale);
    } else {
      expense = money(bookValue.multiply(rate), currencyScale);
      if (bookValue.subtract(expense).compare(salvage) < 0) expense = bookValue.subtract(salvage);
    }
    if (expense.compare("0") < 0) expense = Decimal.from("0");
    accumulated = accumulated.add(expense);
    bookValue = bookValue.subtract(expense);
    schedule.push(Object.freeze({
      period,
      depreciationExpense: expense.toString(),
      accumulatedDepreciation: accumulated.toString(),
      bookValue: bookValue.toString(),
    }));
  }
  return result({
    method,
    cost: assetCost.toString(),
    salvageValue: salvage.toString(),
    usefulLifePeriods,
    schedule: Object.freeze(schedule),
    totalDepreciation: accumulated.toString(),
    endingBookValue: bookValue.toString(),
    reconciled: accumulated.add(bookValue).compare(assetCost) === 0,
  });
}

/** Loan amortization: equal payments, interest/principal split per period. */
export function calculateLoanAmortization(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
    allowedFields: ["principal", "annualInterestRatePercent", "periods", "paymentsPerYear", "currencyScale"],
    label: "loan input",
  });
  const { principal, annualInterestRatePercent, periods, paymentsPerYear = 12, currencyScale = 0 } = input;
  const loanPrincipal = nonNegative(principal, "principal");
  if (loanPrincipal.compare("0") === 0) fail("INVALID_FINANCE_INPUT", "principal must be above zero.");
  const annualRate = nonNegative(annualInterestRatePercent, "annualInterestRatePercent");
  if (!Number.isInteger(periods) || periods < 1 || periods > 1200) fail("INVALID_FINANCE_INPUT", "periods must be an integer from 1 to 1200.");
  if (!Number.isInteger(paymentsPerYear) || paymentsPerYear < 1 || paymentsPerYear > 365) fail("INVALID_FINANCE_INPUT", "paymentsPerYear must be an integer from 1 to 365.");

  const periodRate = annualRate.divide("100", 18).value.divide(String(paymentsPerYear), 18).value;
  let payment;
  if (periodRate.compare("0") === 0) {
    payment = money(loanPrincipal.divide(String(periods), 12).value, currencyScale);
  } else {
    // payment = P * r / (1 - (1+r)^-n), computed with exact Decimal powers
    let factor = Decimal.from("1");
    const onePlusR = Decimal.from("1").add(periodRate);
    for (let i = 0; i < periods; i += 1) factor = factor.multiply(onePlusR);
    const discount = Decimal.from("1").subtract(Decimal.from("1").divide(factor, 18).value);
    payment = money(loanPrincipal.multiply(periodRate).divide(discount, 18).value, currencyScale);
  }

  const schedule = [];
  let balance = loanPrincipal;
  let totalInterest = Decimal.from("0");
  let totalPaid = Decimal.from("0");
  for (let period = 1; period <= periods; period += 1) {
    const interest = money(balance.multiply(periodRate), currencyScale);
    let principalPart = payment.subtract(interest);
    let actualPayment = payment;
    if (period === periods || principalPart.compare(balance) > 0) {
      principalPart = balance;
      actualPayment = principalPart.add(interest);
    }
    balance = balance.subtract(principalPart);
    totalInterest = totalInterest.add(interest);
    totalPaid = totalPaid.add(actualPayment);
    schedule.push(Object.freeze({
      period,
      payment: actualPayment.toString(),
      interest: interest.toString(),
      principal: principalPart.toString(),
      balance: balance.toString(),
    }));
  }
  return result({
    principal: loanPrincipal.toString(),
    annualInterestRatePercent: annualRate.toString(),
    periods,
    paymentsPerYear,
    paymentPerPeriod: payment.toString(),
    schedule: Object.freeze(schedule),
    totalInterest: totalInterest.toString(),
    totalPaid: totalPaid.toString(),
    endingBalance: balance.toString(),
    reconciled: balance.compare("0") === 0,
  });
}

/** AR/AP aging buckets from due dates, as of a given date. */
export function calculateAging(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
    allowedFields: ["items", "asOfDate", "currencyScale"],
    label: "aging input",
  });
  const { items, asOfDate, currencyScale = 0 } = input;
  assertDenseDataArray(items, { invalidCode: "INVALID_FINANCE_INPUT", label: "items", maxLength: 100000 });
  const asOf = Date.parse(asOfDate);
  if (!Number.isFinite(asOf)) fail("INVALID_FINANCE_INPUT", "asOfDate must be a valid date.");
  const buckets = { current: Decimal.from("0"), days1To30: Decimal.from("0"), days31To60: Decimal.from("0"), days61To90: Decimal.from("0"), over90: Decimal.from("0") };
  const counts = { current: 0, days1To30: 0, days31To60: 0, days61To90: 0, over90: 0 };
  let total = Decimal.from("0");
  const lines = items.map((item, index) => {
    assertPlainDataObject(item, {
      invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
      allowedFields: ["id", "amount", "dueDate", "paidAmount"],
      label: "items[" + index + "]",
    });
    const amount = money(nonNegative(item.amount, "amount"), currencyScale);
    const paid = money(nonNegative(item.paidAmount ?? 0, "paidAmount"), currencyScale);
    const outstanding = amount.subtract(paid);
    if (outstanding.compare("0") < 0) fail("INVALID_FINANCE_INPUT", "paidAmount cannot exceed amount for item " + (item.id ?? index));
    const due = Date.parse(item.dueDate);
    if (!Number.isFinite(due)) fail("INVALID_FINANCE_INPUT", "dueDate must be a valid date for item " + (item.id ?? index));
    const overdueDays = Math.floor((asOf - due) / 86400000);
    const bucket = overdueDays <= 0 ? "current" : overdueDays <= 30 ? "days1To30" : overdueDays <= 60 ? "days31To60" : overdueDays <= 90 ? "days61To90" : "over90";
    if (outstanding.compare("0") > 0) {
      buckets[bucket] = buckets[bucket].add(outstanding);
      counts[bucket] += 1;
      total = total.add(outstanding);
    }
    return Object.freeze({ id: item.id ?? String(index), outstanding: outstanding.toString(), overdueDays, bucket });
  });
  const bucketStrings = Object.fromEntries(Object.entries(buckets).map(([key, value]) => [key, value.toString()]));
  const bucketSum = Object.values(buckets).reduce((sum, value) => sum.add(value), Decimal.from("0"));
  return result({
    asOfDate,
    buckets: Object.freeze(bucketStrings),
    counts: Object.freeze(counts),
    totalOutstanding: total.toString(),
    lines: Object.freeze(lines),
    reconciled: bucketSum.compare(total) === 0,
  });
}

/** Budget vs actual variance per line, with favorable/unfavorable reading. */
export function calculateBudgetVariance(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
    allowedFields: ["lines", "currencyScale"],
    label: "budget variance input",
  });
  const { lines, currencyScale = 0 } = input;
  assertDenseDataArray(lines, { invalidCode: "INVALID_FINANCE_INPUT", label: "lines", maxLength: 10000 });
  if (lines.length === 0) fail("INVALID_FINANCE_INPUT", "lines cannot be empty.");
  let totalBudget = Decimal.from("0");
  let totalActual = Decimal.from("0");
  const results = lines.map((line, index) => {
    assertPlainDataObject(line, {
      invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
      allowedFields: ["label", "kind", "budget", "actual"],
      label: "lines[" + index + "]",
    });
    if (!["revenue", "expense"].includes(line.kind)) fail("INVALID_FINANCE_INPUT", "kind must be revenue or expense.");
    const budget = money(Decimal.from(line.budget), currencyScale);
    const actual = money(Decimal.from(line.actual), currencyScale);
    const variance = actual.subtract(budget);
    const variancePercent = budget.compare("0") === 0
      ? null
      : variance.divide(budget, 12).value.multiply("100").toString();
    const favorable = line.kind === "revenue" ? variance.compare("0") >= 0 : variance.compare("0") <= 0;
    totalBudget = totalBudget.add(budget);
    totalActual = totalActual.add(actual);
    return Object.freeze({
      label: line.label, kind: line.kind,
      budget: budget.toString(), actual: actual.toString(),
      variance: variance.toString(), variancePercent, favorable,
    });
  });
  return result({
    lines: Object.freeze(results),
    totalBudget: totalBudget.toString(),
    totalActual: totalActual.toString(),
    totalVariance: totalActual.subtract(totalBudget).toString(),
  });
}

/** Progressive tax brackets and simple withholding. Brackets are caller-supplied law, never invented. */
export function calculateProgressiveTax(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
    allowedFields: ["taxableIncome", "brackets", "currencyScale"],
    label: "tax input",
  });
  const { taxableIncome, brackets, currencyScale = 0 } = input;
  const income = nonNegative(taxableIncome, "taxableIncome");
  assertDenseDataArray(brackets, { invalidCode: "INVALID_FINANCE_INPUT", label: "brackets", maxLength: 100 });
  if (brackets.length === 0) fail("INVALID_FINANCE_INPUT", "brackets cannot be empty; supply the applicable tax law.");
  let previousLimit = Decimal.from("0");
  let remaining = income;
  let totalTax = Decimal.from("0");
  const lines = [];
  brackets.forEach((bracket, index) => {
    assertPlainDataObject(bracket, {
      invalidCode: "INVALID_FINANCE_INPUT", unexpectedCode: "UNEXPECTED_FINANCE_FIELD",
      allowedFields: ["upTo", "ratePercent"],
      label: "brackets[" + index + "]",
    });
    const rate = nonNegative(bracket.ratePercent, "ratePercent");
    if (rate.compare("100") > 0) fail("INVALID_FINANCE_INPUT", "ratePercent cannot exceed 100.");
    const isLast = index === brackets.length - 1;
    let width;
    if (bracket.upTo === null || bracket.upTo === undefined) {
      if (!isLast) fail("INVALID_FINANCE_INPUT", "only the last bracket may be open-ended.");
      width = remaining;
    } else {
      const limit = nonNegative(bracket.upTo, "upTo");
      if (limit.compare(previousLimit) <= 0) fail("INVALID_FINANCE_INPUT", "bracket upTo limits must strictly increase.");
      width = limit.subtract(previousLimit);
      if (width.compare(remaining) > 0) width = remaining;
      previousLimit = limit;
    }
    if (remaining.compare("0") > 0 && width.compare("0") > 0) {
      const tax = money(width.multiply(rate).divide("100", 12).value, currencyScale);
      totalTax = totalTax.add(tax);
      lines.push(Object.freeze({ bracket: index + 1, taxedAmount: width.toString(), ratePercent: rate.toString(), tax: tax.toString() }));
      remaining = remaining.subtract(width);
    }
  });
  const effectiveRate = income.compare("0") === 0
    ? "0"
    : totalTax.divide(income, 12).value.multiply("100").toString();
  return result({
    taxableIncome: income.toString(),
    bracketsApplied: Object.freeze(lines),
    totalTax: totalTax.toString(),
    effectiveRatePercent: effectiveRate,
    netAfterTax: income.subtract(totalTax).toString(),
  });
}
