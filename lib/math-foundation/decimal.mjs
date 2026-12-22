const MAX_INPUT_LENGTH = 128;
const MAX_SCALE = 30;
const MAX_INTEGER_DIGITS = 60;
const MAX_COEFFICIENT_DIGITS = MAX_INTEGER_DIGITS + MAX_SCALE;

export class MathFoundationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MathFoundationError";
    this.code = code;
  }
}

function pow10(power) {
  if (!Number.isInteger(power) || power < 0 || power > MAX_COEFFICIENT_DIGITS) {
    throw new MathFoundationError("DECIMAL_RANGE", "Decimal scale is outside the supported range.");
  }
  return 10n ** BigInt(power);
}

function normalize(coefficient, scale) {
  if (coefficient === 0n) return { coefficient: 0n, scale: 0 };
  while (scale > 0 && coefficient % 10n === 0n) {
    coefficient /= 10n;
    scale -= 1;
  }
  return { coefficient, scale };
}

export class Decimal {
  constructor(coefficient, scale = 0) {
    if (typeof coefficient !== "bigint" || !Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) {
      throw new MathFoundationError("DECIMAL_RANGE", "Invalid decimal coefficient or scale.");
    }
    const digits = (coefficient < 0n ? -coefficient : coefficient).toString().length;
    if (coefficient !== 0n && (digits > MAX_COEFFICIENT_DIGITS || Math.max(0, digits - scale) > MAX_INTEGER_DIGITS)) {
      throw new MathFoundationError("DECIMAL_RANGE", "Decimal precision or magnitude exceeds the supported range.");
    }
    const normalized = normalize(coefficient, scale);
    this.coefficient = normalized.coefficient;
    this.scale = normalized.scale;
    Object.freeze(this);
  }

  static from(value) {
    if (value instanceof Decimal) return value;
    if (typeof value === "bigint") return new Decimal(value, 0);
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value)) {
        throw new MathFoundationError("UNSAFE_NUMBER", "Numbers must be supplied as decimal strings; only safe integer numbers are accepted.");
      }
      return new Decimal(BigInt(value), 0);
    }
    if (typeof value !== "string" || value.length === 0 || value.length > MAX_INPUT_LENGTH) {
      throw new MathFoundationError("INVALID_DECIMAL", "Decimal input must be a non-empty string within the supported length.");
    }
    const source = value.trim();
    const match = source.match(/^([+-]?)(\\d+)(?:\\.(\\d+))?$/);
    if (!match) {
      throw new MathFoundationError("INVALID_DECIMAL", "Use a plain decimal string without exponent notation or separators.");
    }
    const fraction = match[3] || "";
    const integer = match[2].replace(/^0+(?=\\d)/, "");
    if (fraction.length > MAX_SCALE || integer.length > MAX_INTEGER_DIGITS) {
      throw new MathFoundationError("DECIMAL_RANGE", "Decimal precision or magnitude exceeds the supported range.");
    }
    const digits = (integer + fraction).replace(/^0+(?=\\d)/, "");
    const coefficient = BigInt(digits || "0") * (match[1] === "-" ? -1n : 1n);
    return new Decimal(coefficient, fraction.length);
  }

  toString() {
    const negative = this.coefficient < 0n;
    const digits = (negative ? -this.coefficient : this.coefficient).toString();
    if (this.scale === 0) return (negative ? "-" : "") + digits;
    const padded = digits.padStart(this.scale + 1, "0");
    const split = padded.length - this.scale;
    return (negative ? "-" : "") + padded.slice(0, split) + "." + padded.slice(split);
  }

  add(other) {
    const right = Decimal.from(other);
    const scale = Math.max(this.scale, right.scale);
    const a = this.coefficient * pow10(scale - this.scale);
    const b = right.coefficient * pow10(scale - right.scale);
    return new Decimal(a + b, scale);
  }

  subtract(other) {
    const right = Decimal.from(other);
    return this.add(new Decimal(-right.coefficient, right.scale));
  }

  multiply(other) {
    const right = Decimal.from(other);
    if (this.coefficient === 0n || right.coefficient === 0n) return new Decimal(0n, 0);
    const scale = this.scale + right.scale;
    if (scale > MAX_SCALE) {
      throw new MathFoundationError("DECIMAL_RANGE", "Multiplication would exceed the supported decimal scale.");
    }
    return new Decimal(this.coefficient * right.coefficient, scale);
  }

  divide(other, precision = 12) {
    const right = Decimal.from(other);
    if (right.coefficient === 0n) {
      throw new MathFoundationError("DIVISION_BY_ZERO", "Division by zero is not allowed.");
    }
    if (!Number.isInteger(precision) || precision < 0 || precision > MAX_SCALE) {
      throw new MathFoundationError("INVALID_PRECISION", "Division precision must be an integer from 0 to 30.");
    }
    const exponent = right.scale + precision - this.scale;
    let numerator = this.coefficient < 0n ? -this.coefficient : this.coefficient;
    let denominator = right.coefficient < 0n ? -right.coefficient : right.coefficient;
    if (exponent >= 0) numerator *= pow10(exponent);
    else denominator *= pow10(-exponent);
    let quotient = numerator / denominator;
    const remainder = numerator % denominator;
    if (remainder * 2n >= denominator) quotient += 1n;
    if ((this.coefficient < 0n) !== (right.coefficient < 0n)) quotient = -quotient;
    return { value: new Decimal(quotient, precision), exact: remainder === 0n };
  }

  modulo(other) {
    const right = Decimal.from(other);
    if (right.coefficient === 0n) {
      throw new MathFoundationError("DIVISION_BY_ZERO", "Modulo by zero is not allowed.");
    }
    const scale = Math.max(this.scale, right.scale);
    const a = this.coefficient * pow10(scale - this.scale);
    const b = right.coefficient * pow10(scale - right.scale);
    return new Decimal(a % b, scale);
  }

  compare(other) {
    const right = Decimal.from(other);
    const scale = Math.max(this.scale, right.scale);
    const a = this.coefficient * pow10(scale - this.scale);
    const b = right.coefficient * pow10(scale - right.scale);
    return a < b ? -1 : a > b ? 1 : 0;
  }
}
