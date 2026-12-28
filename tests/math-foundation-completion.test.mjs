import test from "node:test";
import assert from "node:assert/strict";
import { calculatePayroll, calculatePayrollBatch } from "../lib/math-foundation/payroll.mjs";
import {
  calculateAging,
  calculateBudgetVariance,
  calculateDepreciation,
  calculateLoanAmortization,
  calculateProgressiveTax,
} from "../lib/math-foundation/finance-extras.mjs";
import {
  calculatePosCreditSettlement,
  calculatePosReturn,
  checkIdempotency,
} from "../lib/math-foundation/pos-settlement.mjs";

const saleLine = { lineId: "a", quantity: 2, unitPrice: "10000", discountPercent: 0, taxRatePercent: 0, taxMode: "exclusive" };

test("monthly payroll deducts absent days, not paid leave, adds OT and allowances", () => {
  const result = calculatePayroll({
    payType: "monthly", baseAmount: "300000", scheduledDays: 26,
    presentDays: 23, absentDays: 2, paidLeaveDays: 1, overtimeHours: 4,
    allowances: [{ label: "meal", amount: "20000" }], advanceDeduction: "50000",
  });
  assert.equal(result.earnedBase, "276923");
  assert.equal(result.overtimePay, "8654");
  assert.equal(result.netPay, "255577");
});

test("daily, hourly and piece-rate payroll", () => {
  assert.equal(calculatePayroll({ payType: "daily", baseAmount: "15000", presentDays: 20, paidLeaveDays: 1 }).netPay, "315000");
  assert.equal(calculatePayroll({ payType: "hourly", baseAmount: "2000", hoursWorked: 160, overtimeHours: 10 }).netPay, "350000");
  assert.equal(calculatePayroll({ payType: "piece-rate", baseAmount: "500", unitsProduced: 640 }).netPay, "320000");
  assert.throws(
    () => calculatePayroll({ payType: "monthly", baseAmount: "100000", scheduledDays: 26, absentDays: 30 }),
    /cannot exceed scheduledDays/,
  );
  assert.throws(
    () => calculatePayroll({ payType: "daily", baseAmount: "10000", presentDays: 1, advanceDeduction: "99999" }),
    /Deductions exceed gross pay/,
  );
});

test("payroll batch reconciles totals", () => {
  const batch = calculatePayrollBatch({
    employees: [
      { employeeId: "e1", payroll: { payType: "daily", baseAmount: "15000", presentDays: 20 } },
      { employeeId: "e2", payroll: { payType: "hourly", baseAmount: "2000", hoursWorked: 100 } },
    ],
  });
  assert.equal(batch.totalNetPay, "500000");
  assert.equal(batch.reconciled, true);
});

test("depreciation lands exactly on salvage value", () => {
  const straight = calculateDepreciation({ cost: "1200000", salvageValue: "200000", usefulLifePeriods: 5 });
  assert.equal(straight.schedule[0].depreciationExpense, "200000");
  assert.equal(straight.endingBookValue, "200000");
  assert.equal(straight.reconciled, true);
  const declining = calculateDepreciation({ cost: "1000000", salvageValue: "100000", usefulLifePeriods: 5, method: "declining-balance" });
  assert.equal(declining.endingBookValue, "100000");
  assert.equal(declining.reconciled, true);
});

test("loan amortization ends at zero balance", () => {
  const loan = calculateLoanAmortization({ principal: "1000000", annualInterestRatePercent: "12", periods: 12 });
  assert.equal(loan.paymentPerPeriod, "88849");
  assert.equal(loan.endingBalance, "0");
  assert.equal(loan.reconciled, true);
  const free = calculateLoanAmortization({ principal: "120000", annualInterestRatePercent: "0", periods: 12 });
  assert.equal(free.paymentPerPeriod, "10000");
  assert.equal(free.totalInterest, "0");
});

test("aging buckets, budget variance and progressive tax", () => {
  const aging = calculateAging({
    asOfDate: "2027-01-31",
    items: [
      { id: "1", amount: "100000", dueDate: "2027-02-15" },
      { id: "2", amount: "50000", dueDate: "2027-01-10", paidAmount: "20000" },
      { id: "3", amount: "80000", dueDate: "2026-09-01" },
    ],
  });
  assert.equal(aging.buckets.current, "100000");
  assert.equal(aging.buckets.days1To30, "30000");
  assert.equal(aging.buckets.over90, "80000");
  assert.equal(aging.reconciled, true);

  const variance = calculateBudgetVariance({
    lines: [
      { label: "sales", kind: "revenue", budget: "1000000", actual: "1100000" },
      { label: "rent", kind: "expense", budget: "200000", actual: "210000" },
    ],
  });
  assert.equal(variance.lines[0].favorable, true);
  assert.equal(variance.lines[1].favorable, false);

  const tax = calculateProgressiveTax({
    taxableIncome: "5000000",
    brackets: [
      { upTo: "2000000", ratePercent: "0" },
      { upTo: "4000000", ratePercent: "5" },
      { upTo: null, ratePercent: "10" },
    ],
  });
  assert.equal(tax.totalTax, "200000");
  assert.equal(tax.effectiveRatePercent, "4");
});

test("partial payment and credit sale settlement", () => {
  const partial = calculatePosCreditSettlement({
    sale: { currencyScale: 0, lines: [saleLine] },
    tenders: [{ tenderId: "t1", method: "cash", amount: "12000" }],
    creditApproved: true, creditLimit: "50000", existingReceivable: "10000", dueDate: "2027-01-15",
  });
  assert.equal(partial.settlementType, "partial-payment");
  assert.equal(partial.receivable, "8000");
  assert.equal(partial.totalReceivableAfter, "18000");
  assert.throws(
    () => calculatePosCreditSettlement({
      sale: { currencyScale: 0, lines: [saleLine] },
      tenders: [{ tenderId: "t1", method: "cash", amount: "12000" }],
    }),
    /credit approval/,
  );
  assert.throws(
    () => calculatePosCreditSettlement({
      sale: { currencyScale: 0, lines: [saleLine] },
      tenders: [{ tenderId: "t1", method: "cash", amount: "0" }],
      creditApproved: true, creditLimit: "15000", existingReceivable: "10000", dueDate: "2027-01-15",
    }),
    /credit limit/,
  );
});

test("sales return refunds exactly and restocks at unit cost", () => {
  const result = calculatePosReturn({
    originalLines: [{ ...saleLine, unitCost: "7000" }],
    returnLines: [{ lineId: "a", quantity: 1 }],
  });
  assert.equal(result.totalRefund, "10000");
  assert.equal(result.restockValue, "7000");
  assert.throws(
    () => calculatePosReturn({
      originalLines: [{ ...saleLine, unitCost: "7000" }],
      returnLines: [{ lineId: "a", quantity: 3 }],
    }),
    /exceeds sold quantity/,
  );
});

test("idempotency: retry replays, conflict stops", () => {
  assert.equal(checkIdempotency({ key: "k1", payloadFingerprint: "f1" }).decision, "proceed");
  assert.equal(
    checkIdempotency({ key: "k1", payloadFingerprint: "f1", existing: { key: "k1", payloadFingerprint: "f1", resultReference: "sale-9" } }).decision,
    "replay-existing-result",
  );
  assert.equal(
    checkIdempotency({ key: "k1", payloadFingerprint: "f2", existing: { key: "k1", payloadFingerprint: "f1" } }).decision,
    "conflict-stop",
  );
});
