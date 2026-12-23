import { Decimal, MathFoundationError } from "./decimal.mjs";

const METHODS = Object.freeze(["classic", "fibonacci", "woodie", "camarilla", "demark"]);
const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const display = (value, precision) => value.divide("1", precision).value.toString();
const divide = (value, denominator) => value.divide(String(denominator), 12).value;
const absolute = value => value.compare("0") < 0 ? new Decimal(-value.coefficient, value.scale) : value;

function validate(input) {
  if (!plain(input)) fail("INVALID_PIVOT_INPUT", "input must be a plain object.");
  const allowed = ["high", "low", "close", "open", "method", "precision"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) fail("UNEXPECTED_PIVOT_FIELD", "Unexpected input field: " + key + ".");
  const method = input.method ?? "classic";
  if (!METHODS.includes(method)) fail("INVALID_PIVOT_METHOD", "method must be classic, fibonacci, woodie, camarilla or demark.");
  const precision = input.precision ?? 8;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  const high = Decimal.from(input.high);
  const low = Decimal.from(input.low);
  const close = Decimal.from(input.close);
  const open = input.open === undefined ? null : Decimal.from(input.open);
  for (const [name, value] of [["high", high], ["low", low], ["close", close], ["open", open]]) {
    if (value === null) continue;
    if (value.compare("0") <= 0) fail("INVALID_PIVOT_PRICE", name + " must be greater than zero.");
    if (value.scale > 6) fail("INVALID_PIVOT_PRICE_SCALE", "OHLC prices may contain at most 6 decimal places.");
  }
  if (low.compare(high) > 0 || close.compare(low) < 0 || close.compare(high) > 0 || (open && (open.compare(low) < 0 || open.compare(high) > 0))) {
    fail("INVALID_PIVOT_OHLC", "OHLC values must satisfy low <= open/close <= high and low <= high.");
  }
  if (method === "demark" && open === null) fail("MISSING_PIVOT_OPEN", "The DeMark method requires the previous period open price.");
  return { high, low, close, open, method, precision };
}

function buildLevels({ high, low, close, open, method }) {
  const range = high.subtract(low);
  let pivot;
  const supports = {};
  const resistances = {};
  if (method === "classic" || method === "fibonacci") {
    pivot = divide(high.add(low).add(close), 3);
    if (method === "classic") {
      supports.S1 = pivot.multiply("2").subtract(high);
      resistances.R1 = pivot.multiply("2").subtract(low);
      supports.S2 = pivot.subtract(range);
      resistances.R2 = pivot.add(range);
      supports.S3 = low.subtract(high.subtract(pivot).multiply("2"));
      resistances.R3 = high.add(pivot.subtract(low).multiply("2"));
    } else {
      for (const [name, ratio] of [["1", "0.382"], ["2", "0.618"], ["3", "1"]]) {
        const offset = range.multiply(ratio);
        supports["S" + name] = pivot.subtract(offset);
        resistances["R" + name] = pivot.add(offset);
      }
    }
  } else if (method === "woodie") {
    pivot = divide(high.add(low).add(close.multiply("2")), 4);
    supports.S1 = pivot.multiply("2").subtract(high);
    resistances.R1 = pivot.multiply("2").subtract(low);
    supports.S2 = pivot.subtract(range);
    resistances.R2 = pivot.add(range);
    supports.S3 = low.subtract(high.subtract(pivot).multiply("2"));
    resistances.R3 = high.add(pivot.subtract(low).multiply("2"));
  } else if (method === "camarilla") {
    pivot = divide(high.add(low).add(close), 3);
    const scaledRange = range.multiply("1.1");
    for (const [name, denominator] of [["1", 12], ["2", 6], ["3", 4], ["4", 2]]) {
      const offset = divide(scaledRange, denominator);
      supports["S" + name] = close.subtract(offset);
      resistances["R" + name] = close.add(offset);
    }
  } else {
    const closeVsOpen = close.compare(open);
    const x = closeVsOpen > 0
      ? high.multiply("2").add(low).add(close)
      : closeVsOpen < 0
        ? high.add(low.multiply("2")).add(close)
        : high.add(low).add(close.multiply("2"));
    pivot = divide(x, 4);
    resistances.R1 = divide(x, 2).subtract(low);
    supports.S1 = divide(x, 2).subtract(high);
  }
  return { pivot, supports, resistances };
}

function nearestLevel(levels, pivot, reference, direction, precision) {
  let nearest = null;
  const pivotRelation = pivot.compare(reference);
  const includePivot = direction === "below" ? pivotRelation <= 0 : pivotRelation >= 0;
  const candidates = [...Object.entries(levels), ...(includePivot ? [["P", pivot]] : [])];
  for (const [name, price] of candidates) {
    const relation = price.compare(reference);
    if ((direction === "below" && relation > 0) || (direction === "above" && relation < 0)) continue;
    if (nearest === null || (direction === "below" ? price.compare(nearest.price) > 0 : price.compare(nearest.price) < 0)) nearest = { name, price };
  }
  if (nearest === null) return null;
  return Object.freeze({ name: nearest.name, price: display(nearest.price, precision), distance: display(absolute(nearest.price.subtract(reference)), precision) });
}

/** Calculate support/resistance pivot levels from the previous completed period OHLC. */
export function calculatePivotPoints(input = {}) {
  const values = validate(input);
  const calculated = buildLevels(values);
  const { pivot, supports, resistances } = calculated;
  const { close, method, precision } = values;
  const position = close.compare(pivot) > 0 ? "above-pivot" : close.compare(pivot) < 0 ? "below-pivot" : "at-pivot";
  const frozenSupports = Object.freeze(Object.fromEntries(Object.entries(supports).map(([name, value]) => [name, display(value, precision)])));
  const frozenResistances = Object.freeze(Object.fromEntries(Object.entries(resistances).map(([name, value]) => [name, display(value, precision)])));
  return Object.freeze({
    ok: true,
    indicator: "Pivot Points",
    method,
    referenceClose: display(close, precision),
    pivot: display(pivot, precision),
    position,
    supports: frozenSupports,
    resistances: frozenResistances,
    nearestSupport: nearestLevel(supports, pivot, close, "below", precision),
    nearestResistance: nearestLevel(resistances, pivot, close, "above", precision),
    interpretation: "Pivot levels are price references derived from a completed period's OHLC. They are not guaranteed support/resistance, forecasts, or standalone trade signals. Select a consistent source period and session boundary; FX daily levels can differ by broker timezone.",
    trace: Object.freeze(["validate-previous-period-ohlc-and-method", "calculate-central-pivot-and-method-specific-levels", "classify-reference-close-position", "identify-nearest-support-and-resistance"])
  });
}

export const PIVOT_POINT_METHODS = METHODS;
