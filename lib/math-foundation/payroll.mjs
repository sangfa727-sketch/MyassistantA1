import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const PAY_TYPES = Object.freeze(["monthly", "daily", "hourly", "piece-rate"]);

function nonNegative(value, name) {
  const amount = Decimal.from(value);
  if (amount.compare("0") < 0) fail("INVALID_PAYROLL_INPUT", name + " cannot be negative.");
  return amount;
}
function money(value, scale) {
  return roundDecimal(value, scale, "half-away-from-zero");
}
function sumItems(items, name, scale) {
  if (items === undefined) return { total: Decimal.from("0"), lines: [] };
  assertDenseDataArray(items, { invalidCode: "INVALID_PAYROLL_INPUT", label: name, maxLength: 1000 });
  let total = Decimal.from("0");
  const lines = items.map((item, index) => {
    assertPlainDataObject(item, {
      invalidCode: "INVALID_PAYROLL_INPUT",
      unexpectedCode: "UNEXPECTED_PAYROLL_FIELD",
      allowedFields: ["label", "amount"],
      label: name + "[" + index + "]",
    });
    if (typeof item.label !== "string" || !item.label.trim()) {
      fail("INVALID_PAYROLL_INPUT", name + "[" + index + "].label is required.");
    }
    const amount = money(nonNegative(item.amount, name + " amount"), scale);
    total = total.add(amount);
    return Object.freeze({ label: item.label.trim(), amount: amount.toString() });
  });
  return { total, lines };
}

/**
 * Deterministic payroll for monthly, daily, hourly and piece-rate staff.
 * Attendance drives monthly/daily pay: absent days deduct at the daily
 * rate, paid leave does not. Overtime, late deduction, allowances,
 * deductions and salary advances are explicit lines, never guessed.
 * The caller supplies the business pattern; this engine only computes it
 * exactly. It does not persist records or move money.
 */
export function calculatePayroll(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_PAYROLL_INPUT",
    unexpectedCode: "UNEXPECTED_PAYROLL_FIELD",
    allowedFields: [
      "payType", "baseAmount", "scheduledDays", "presentDays", "absentDays",
      "paidLeaveDays", "hoursWorked", "unitsProduced", "overtimeHours",
      "overtimeHourlyRate", "overtimeMultiplier", "standardHoursPerDay",
      "lateMinutes", "lateDeductionPerHour", "allowances", "deductions",
      "advanceDeduction", "currencyScale",
    ],
    label: "payroll input",
  });
  const {
    payType, baseAmount, scheduledDays = 0, presentDays = 0, absentDays = 0,
    paidLeaveDays = 0, hoursWorked = 0, unitsProduced = 0, overtimeHours = 0,
    overtimeHourlyRate, overtimeMultiplier = "1.5", standardHoursPerDay = 8,
    lateMinutes = 0, lateDeductionPerHour, allowances, deductions,
    advanceDeduction = 0, currencyScale = 0,
  } = input;

  if (!PAY_TYPES.includes(payType)) fail("INVALID_PAY_TYPE", "payType must be monthly, daily, hourly or piece-rate.");
  if (!Number.isInteger(currencyScale) || currencyScale < 0 || currencyScale > 6) {
    fail("INVALID_PAYROLL_INPUT", "currencyScale must be an integer from 0 to 6.");
  }
  const base = nonNegative(baseAmount, "baseAmount");
  const scheduled = nonNegative(scheduledDays, "scheduledDays");
  const present = nonNegative(presentDays, "presentDays");
  const absent = nonNegative(absentDays, "absentDays");
  const paidLeave = nonNegative(paidLeaveDays, "paidLeaveDays");
  const hours = nonNegative(hoursWorked, "hoursWorked");
  const units = nonNegative(unitsProduced, "unitsProduced");
  const otHours = nonNegative(overtimeHours, "overtimeHours");
  const late = nonNegative(lateMinutes, "lateMinutes");
  const advance = money(nonNegative(advanceDeduction, "advanceDeduction"), currencyScale);
  const stdHours = nonNegative(standardHoursPerDay, "standardHoursPerDay");
  if (stdHours.compare("0") === 0) fail("INVALID_PAYROLL_INPUT", "standardHoursPerDay cannot be zero.");

  let earnedBase;
  let dailyRate = null;
  if (payType === "monthly") {
    if (scheduled.compare("0") === 0) fail("INVALID_PAYROLL_INPUT", "monthly pay needs scheduledDays above zero.");
    if (absent.add(paidLeave).compare(scheduled) > 0) {
      fail("INVALID_ATTENDANCE", "absentDays + paidLeaveDays cannot exceed scheduledDays.");
    }
    dailyRate = base.divide(scheduled, 12).value;
    earnedBase = base.subtract(dailyRate.multiply(absent));
  } else if (payType === "daily") {
    dailyRate = base;
    earnedBase = base.multiply(present.add(paidLeave));
  } else if (payType === "hourly") {
    earnedBase = base.multiply(hours);
  } else {
    earnedBase = base.multiply(units);
  }
  earnedBase = money(earnedBase, currencyScale);

  // Overtime: explicit hourly rate wins; otherwise derive from pay type.
  let overtimePay = Decimal.from("0");
  let otRate = null;
  if (otHours.compare("0") > 0) {
    if (overtimeHourlyRate !== undefined) {
      otRate = nonNegative(overtimeHourlyRate, "overtimeHourlyRate");
    } else {
      const multiplier = nonNegative(overtimeMultiplier, "overtimeMultiplier");
      let hourlyBase;
      if (payType === "hourly") hourlyBase = base;
      else if (dailyRate) hourlyBase = dailyRate.divide(stdHours, 12).value;
      else fail("MISSING_OVERTIME_RATE", "piece-rate overtime needs an explicit overtimeHourlyRate.");
      otRate = hourlyBase.multiply(multiplier);
    }
    overtimePay = money(otRate.multiply(otHours), currencyScale);
  }

  let lateDeduction = Decimal.from("0");
  if (late.compare("0") > 0) {
    if (lateDeductionPerHour === undefined) {
      fail("MISSING_LATE_RATE", "lateMinutes needs lateDeductionPerHour so the deduction is explicit, not guessed.");
    }
    const perHour = nonNegative(lateDeductionPerHour, "lateDeductionPerHour");
    lateDeduction = money(perHour.multiply(late).divide("60", 12).value, currencyScale);
  }

  const allowanceResult = sumItems(allowances, "allowances", currencyScale);
  const deductionResult = sumItems(deductions, "deductions", currencyScale);

  const grossPay = earnedBase.add(overtimePay).add(allowanceResult.total);
  const totalDeductions = lateDeduction.add(deductionResult.total).add(advance);
  const netPay = grossPay.subtract(totalDeductions);
  if (netPay.compare("0") < 0) {
    fail("NEGATIVE_NET_PAY", "Deductions exceed gross pay; review advances/deductions instead of paying a negative amount.");
  }

  return Object.freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.0.0",
    payType,
    baseAmount: base.toString(),
    dailyRate: dailyRate ? money(dailyRate, currencyScale).toString() : null,
    attendance: Object.freeze({
      scheduledDays: scheduled.toString(),
      presentDays: present.toString(),
      absentDays: absent.toString(),
      paidLeaveDays: paidLeave.toString(),
      lateMinutes: late.toString(),
      overtimeHours: otHours.toString(),
    }),
    earnedBase: earnedBase.toString(),
    overtimeRate: otRate ? money(otRate, currencyScale).toString() : null,
    overtimePay: overtimePay.toString(),
    allowances: Object.freeze(allowanceResult.lines),
    totalAllowances: allowanceResult.total.toString(),
    grossPay: grossPay.toString(),
    lateDeduction: lateDeduction.toString(),
    deductions: Object.freeze(deductionResult.lines),
    advanceDeduction: advance.toString(),
    totalDeductions: totalDeductions.toString(),
    netPay: netPay.toString(),
    currencyScale,
    trace: Object.freeze([
      "validate-attendance-against-schedule",
      "earn-base-by-pay-type-absent-deducts-paid-leave-does-not",
      "overtime-at-explicit-or-derived-rate",
      "late-allowance-deduction-advance-lines-explicit",
      "net-equals-gross-minus-deductions-never-negative",
    ]),
  });
}

/** Batch payroll: many employees, one reconciled total. */
export function calculatePayrollBatch(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_PAYROLL_INPUT",
    unexpectedCode: "UNEXPECTED_PAYROLL_FIELD",
    allowedFields: ["employees"],
    label: "payroll batch input",
  });
  assertDenseDataArray(input.employees, { invalidCode: "INVALID_PAYROLL_INPUT", label: "employees", maxLength: 10000 });
  if (input.employees.length === 0) fail("INVALID_PAYROLL_INPUT", "employees cannot be empty.");
  const seen = new Set();
  let totalGross = Decimal.from("0");
  let totalNet = Decimal.from("0");
  let totalDeductions = Decimal.from("0");
  const results = input.employees.map((employee, index) => {
    assertPlainDataObject(employee, {
      invalidCode: "INVALID_PAYROLL_INPUT",
      unexpectedCode: "UNEXPECTED_PAYROLL_FIELD",
      allowedFields: ["employeeId", "payroll"],
      label: "employees[" + index + "]",
    });
    if (typeof employee.employeeId !== "string" || !employee.employeeId.trim()) {
      fail("INVALID_PAYROLL_INPUT", "employees[" + index + "].employeeId is required.");
    }
    if (seen.has(employee.employeeId)) fail("DUPLICATE_EMPLOYEE", "Duplicate employeeId: " + employee.employeeId);
    seen.add(employee.employeeId);
    const result = calculatePayroll(employee.payroll ?? {});
    totalGross = totalGross.add(Decimal.from(result.grossPay));
    totalNet = totalNet.add(Decimal.from(result.netPay));
    totalDeductions = totalDeductions.add(Decimal.from(result.totalDeductions));
    return Object.freeze({ employeeId: employee.employeeId, ...result });
  });
  return Object.freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.0.0",
    employeeCount: results.length,
    employees: Object.freeze(results),
    totalGrossPay: totalGross.toString(),
    totalDeductions: totalDeductions.toString(),
    totalNetPay: totalNet.toString(),
    reconciled: totalGross.subtract(totalDeductions).compare(totalNet) === 0,
  });
}
