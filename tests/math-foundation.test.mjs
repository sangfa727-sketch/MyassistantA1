import test from "node:test";
import assert from "node:assert/strict";
import { Decimal, MathFoundationError } from "../lib/math-foundation/decimal.mjs";
import { calculateDecimal } from "../lib/math-foundation/index.mjs";

test("decimal addition and subtraction avoid binary floating-point errors", () => {
  assert.equal(Decimal.from("0.1").add("0.2").toString(), "0.3");
  assert.equal(Decimal.from("1.00").subtract("0.09").toString(), "0.91");
  assert.equal(Decimal.from("-4.2").add("1.1").toString(), "-3.1");
});

test("decimal modulo is exact and follows the dividend sign", () => {
  assert.equal(Decimal.from("10.5").modulo("3").toString(), "1.5");
  assert.equal(Decimal.from("-10").modulo("3").toString(), "-1");
  assert.throws(() => Decimal.from("10").modulo("0"), (error) => error.code === "DIVISION_BY_ZERO");
});

test("decimal multiplication is exact within the configured scale", () => {
  assert.equal(Decimal.from("19.99").multiply("3").toString(), "59.97");
  assert.equal(Decimal.from("-1.25").multiply("2.4").toString(), "-3");
  assert.equal(Decimal.from("0").multiply("999").toString(), "0");
});

test("division reports exactness and rounds half away from zero", () => {
  const exact = Decimal.from("1").divide("4", 4);
  assert.equal(exact.value.toString(), "0.25");
  assert.equal(exact.exact, true);
  assert.equal(Decimal.from("1").divide("3", 4).value.toString(), "0.3333");
  assert.equal(Decimal.from("1").divide("8", 2).value.toString(), "0.13");
  assert.equal(Decimal.from("-1").divide("8", 2).value.toString(), "-0.13");
});

test("calculator contract returns deterministic provenance metadata", () => {
  const result = calculateDecimal({ operation: "add", operands: ["100000000000000000.01", "0.09"] });
  assert.equal(result.result, "100000000000000000.1");
  assert.equal(result.exact, true);
  assert.equal(result.engine, "decimal-bigint-v1");
  assert.deepEqual(result.trace, ["parse-decimal", "compute-with-bigint", "normalize-result"]);
});

test("rejects unsafe JavaScript numbers, exponent notation and malformed decimals", () => {
  assert.throws(() => Decimal.from(0.1), (error) => error.code === "UNSAFE_NUMBER");
  for (const value of ["1e3", "1,000", ".5", "5.", "--2", ""]) {
    assert.throws(() => Decimal.from(value), MathFoundationError);
  }
});

test("rejects division by zero, invalid operations, operands and precision", () => {
  assert.throws(() => calculateDecimal({ operation: "divide", operands: ["1", "0"] }), (error) => error.code === "DIVISION_BY_ZERO");
  assert.throws(() => calculateDecimal({ operation: "power", operands: ["2", "3"] }), (error) => error.code === "UNSUPPORTED_OPERATION");
  assert.equal(calculateDecimal({ operation: "modulo", operands: ["17", "5"] }).result, "2");
  assert.throws(() => calculateDecimal({ operation: "add", operands: ["1"] }), (error) => error.code === "INVALID_OPERANDS");
  assert.throws(() => calculateDecimal({ operation: "divide", operands: ["1", "3"], precision: 31 }), (error) => error.code === "INVALID_PRECISION");
});

test("comparison handles sign and differing scales", () => {
  assert.equal(Decimal.from("1.20").compare("1.2"), 0);
  assert.equal(Decimal.from("-1.21").compare("-1.2"), -1);
  assert.equal(Decimal.from("0").compare("-0.001"), 1);
});

test("constructor and BigInt inputs enforce the same magnitude bounds", () => {
  const oversized = 10n ** 60n;
  assert.throws(() => new Decimal(oversized), (error) => error.code === "DECIMAL_RANGE");
  assert.throws(() => Decimal.from(oversized), (error) => error.code === "DECIMAL_RANGE");
  assert.throws(() => Decimal.from("9".repeat(60)).multiply("10"), (error) => error.code === "DECIMAL_RANGE");
});

test("zero multiplication stays zero at maximum supported fractional precision", () => {
  const tiny = Decimal.from("0." + "0".repeat(29) + "1");
  assert.equal(Decimal.from("0").multiply(tiny).toString(), "0");
});
