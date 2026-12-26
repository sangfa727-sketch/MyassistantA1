import { MathFoundationError } from "./decimal.mjs";

/** Reject objects whose own-property reads could execute caller-controlled code. */
export function assertPlainDataObject(value, { invalidCode, unexpectedCode, allowedFields, label }) {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new MathFoundationError(invalidCode, label + " must be a plain object.");
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      throw new MathFoundationError(invalidCode, label + " cannot contain symbol properties.");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new MathFoundationError(invalidCode, label + " properties must be enumerable own data properties.");
    }
    if (!allowedFields.includes(key)) {
      throw new MathFoundationError(unexpectedCode, "Unexpected " + label + " field: " + key + ".");
    }
  }
}

/** Reject sparse arrays, accessors, symbols, and custom array properties before iteration. */
export function assertDenseDataArray(value, { invalidCode, label, maxLength }) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > maxLength) {
    throw new MathFoundationError(invalidCode, label + " must be a standard array within the allowed length.");
  }
  for (const key of Reflect.ownKeys(value)) {
    if (key === "length") continue;
    if (typeof key !== "string" || !/^(0|[1-9]\\d*)$/.test(key) ||
        Number(key) >= value.length || String(Number(key)) !== key) {
      throw new MathFoundationError(invalidCode, label + " cannot contain custom or symbol properties.");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new MathFoundationError(invalidCode, label + " entries must be enumerable own data properties.");
    }
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      throw new MathFoundationError(invalidCode, label + " cannot contain sparse entries.");
    }
  }
}
