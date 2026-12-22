import { Decimal, MathFoundationError } from "./decimal.mjs";

export const ROUNDING_MODES = Object.freeze([
  "half-away-from-zero", "half-even", "toward-zero", "floor", "ceiling"
]);

export function roundDecimal(value, scale, mode = "half-away-from-zero") {
  const decimal = Decimal.from(value);
  if (!Number.isInteger(scale) || scale < 0 || scale > 30) {
    throw new MathFoundationError("INVALID_ROUNDING_SCALE", "Rounding scale must be an integer from 0 to 30.");
  }
  if (!ROUNDING_MODES.includes(mode)) {
    throw new MathFoundationError("INVALID_ROUNDING_MODE", "Unsupported rounding mode.");
  }
  if (decimal.scale <= scale) return decimal;

  const divisor = 10n ** BigInt(decimal.scale - scale);
  const negative = decimal.coefficient < 0n;
  const absolute = negative ? -decimal.coefficient : decimal.coefficient;
  let quotient = absolute / divisor;
  const remainder = absolute % divisor;
  let increment = false;

  if (mode === "half-away-from-zero") increment = remainder * 2n >= divisor;
  else if (mode === "half-even") increment = remainder * 2n > divisor || (remainder * 2n === divisor && quotient % 2n === 1n);
  else if (mode === "floor") increment = negative && remainder > 0n;
  else if (mode === "ceiling") increment = !negative && remainder > 0n;

  if (increment) quotient += 1n;
  return new Decimal(negative ? -quotient : quotient, scale);
}

export function formatFixed(value, scale) {
  const rounded = roundDecimal(value, scale, "toward-zero");
  const negative = rounded.coefficient < 0n;
  const expanded = (negative ? -rounded.coefficient : rounded.coefficient) * (10n ** BigInt(scale - rounded.scale));
  const digits = expanded.toString();
  if (scale === 0) return (negative ? "-" : "") + digits;
  const padded = digits.padStart(scale + 1, "0");
  const split = padded.length - scale;
  return (negative ? "-" : "") + padded.slice(0, split) + "." + padded.slice(split);
}
