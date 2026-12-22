import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const pairInfo = value => {
  if (typeof value !== "string") fail("INVALID_FX_PAIR", "pair must contain two different three-letter uppercase currency codes.");
  const symbol = value.replace("/", "");
  if (!/^[A-Z]{6}$/.test(symbol) || symbol.slice(0, 3) === symbol.slice(3)) fail("INVALID_FX_PAIR", "pair must contain two different three-letter uppercase currency codes.");
  return { symbol, base: symbol.slice(0, 3), quote: symbol.slice(3) };
};
const sqrt = value => {
  if (value < 0n) fail("INVALID_CORRELATION_VARIANCE", "Correlation variance cannot be negative.");
  if (value < 2n) return value;
  let x = value;
  let y = (x + 1n) >> 1n;
  while (y < x) { x = y; y = (x + value / x) >> 1n; }
  return x;
};
const pow10 = n => 10n ** BigInt(n);

/**
 * Pearson correlation of simple percentage returns from aligned FX price series.
 * Every series must use the same observation timestamps and sampling interval.
 */
export function calculateCurrencyCorrelation({ series, precision = 6, minObservations = 3 } = {}) {
  const input = arguments[0] ?? {};
  if (!plain(input)) fail("INVALID_CURRENCY_CORRELATION_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) {
    if (!["series", "precision", "minObservations"].includes(key)) fail("UNEXPECTED_CURRENCY_CORRELATION_FIELD", "Unexpected field: " + key + ".");
  }
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  if (!Number.isInteger(minObservations) || minObservations < 3 || minObservations > 1000) fail("INVALID_MIN_OBSERVATIONS", "minObservations must be an integer from 3 to 1000.");
  if (!Array.isArray(series) || series.length < 2 || series.length > 50) fail("INVALID_CURRENCY_CORRELATION_SERIES", "Provide 2 to 50 FX pair price series.");

  const seen = new Set();
  const normalized = [];
  let priceCount = null;
  for (let i = 0; i < series.length; i += 1) {
    if (!Object.hasOwn(series, i)) fail("INVALID_CURRENCY_CORRELATION_SERIES", "Series cannot be sparse.");
    const row = series[i];
    if (!plain(row)) fail("INVALID_CURRENCY_CORRELATION_ROW", "Each series item must be a plain object.");
    for (const key of Object.keys(row)) {
      if (!["pair", "prices"].includes(key)) fail("UNEXPECTED_CURRENCY_CORRELATION_FIELD", "Unexpected series field: " + key + ".");
    }
    const pair = pairInfo(row.pair);
    if (seen.has(pair.symbol)) fail("DUPLICATE_FX_PAIR", "Each FX pair may appear only once.");
    seen.add(pair.symbol);
    if (!Array.isArray(row.prices) || row.prices.length < minObservations + 1 || row.prices.length > 1001) {
      fail("INSUFFICIENT_CORRELATION_OBSERVATIONS", "Each price series must contain at least minObservations + 1 prices and no more than 1001.");
    }
    if (priceCount !== null && row.prices.length !== priceCount) fail("MISALIGNED_CORRELATION_SERIES", "All price series must have the same number of observations.");
    priceCount = row.prices.length;
    const prices = [];
    for (let j = 0; j < row.prices.length; j += 1) {
      if (!Object.hasOwn(row.prices, j)) fail("INVALID_CURRENCY_CORRELATION_SERIES", "Price series cannot be sparse.");
      const price = Decimal.from(row.prices[j]);
      if (price.compare("0") <= 0) fail("INVALID_CURRENCY_CORRELATION_PRICE", "All FX prices must be greater than zero.");
      prices.push(price);
    }
    normalized.push({ pair, prices });
  }

  const scale = precision + 8;
  const factor = pow10(scale);
  const returns = normalized.map(row => {
    const values = [];
    for (let i = 1; i < row.prices.length; i += 1) {
      const change = row.prices[i].subtract(row.prices[i - 1]).divide(row.prices[i - 1], scale).value;
      const coefficient = change.coefficient * 100n;
      values.push(coefficient * pow10(scale - change.scale));
    }
    return values;
  });
  const count = returns[0].length;
  const stats = returns.map(values => {
    const sum = values.reduce((a, b) => a + b, 0n);
    const sumSquares = values.reduce((a, b) => a + b * b, 0n);
    return { sum, sumSquares };
  });
  const matrix = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const correlations = [];
    for (let j = 0; j < normalized.length; j += 1) {
      const numerator = BigInt(count) * returns[i].reduce((sum, value, k) => sum + value * returns[j][k], 0n) - stats[i].sum * stats[j].sum;
      const varianceI = BigInt(count) * stats[i].sumSquares - stats[i].sum * stats[i].sum;
      const varianceJ = BigInt(count) * stats[j].sumSquares - stats[j].sum * stats[j].sum;
      if (varianceI <= 0n || varianceJ <= 0n) {
        correlations.push(null);
        continue;
      }
      const denominator = sqrt(varianceI * varianceJ);
      const scaled = numerator * pow10(precision);
      let quotient = (scaled < 0n ? -scaled : scaled) / denominator;
      const remainder = (scaled < 0n ? -scaled : scaled) % denominator;
      if (remainder * 2n >= denominator) quotient += 1n;
      if (scaled < 0n) quotient = -quotient;
      if (quotient > pow10(precision)) quotient = pow10(precision);
      if (quotient < -pow10(precision)) quotient = -pow10(precision);
      correlations.push(new Decimal(quotient, precision).toString());
    }
    matrix.push(Object.freeze({
      pair: normalized[i].pair.symbol,
      correlations: Object.freeze(correlations)
    }));
  }
  const pairLabels = normalized.map(row => row.pair.symbol);
  return Object.freeze({
    ok: true,
    method: "pearson-correlation-of-simple-percentage-returns",
    precision,
    returnObservationCount: count,
    pairCount: normalized.length,
    pairs: Object.freeze(pairLabels),
    matrix: Object.freeze(matrix),
    interpretation: "Correlation measures co-movement in the supplied aligned sample, not causation or future behavior. Null means at least one series has zero variance. Correlation is not a standalone diversification or risk guarantee.",
    trace: Object.freeze(["validate-pair-series-and-alignment", "calculate-simple-percentage-returns", "calculate-pearson-correlation", "bound-and-round-correlation-matrix"])
  });
}
