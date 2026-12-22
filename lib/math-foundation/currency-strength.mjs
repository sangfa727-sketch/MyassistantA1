import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const positive = (value, field) => {
  const result = Decimal.from(value);
  if (result.compare("0") <= 0) fail("INVALID_CURRENCY_STRENGTH_VALUE", field + " must be greater than zero.");
  return result;
};
const currencyPair = value => {
  if (typeof value !== "string") fail("INVALID_FX_PAIR", "pair must contain two three-letter uppercase currency codes.");
  const symbol = value.replace("/", "");
  if (!/^[A-Z]{6}$/.test(symbol) || symbol.slice(0, 3) === symbol.slice(3, 6)) fail("INVALID_FX_PAIR", "pair must contain two different three-letter uppercase currency codes.");
  return { symbol, base: symbol.slice(0, 3), quote: symbol.slice(3, 6) };
};

/**
 * Estimate relative currency strength from supplied FX price changes.
 * Scores are weighted mean percentage contributions: positive pair return
 * contributes positively to the base and negatively to the quote currency.
 * This is a relative market-price measure, not a fundamental or predictive signal.
 */
export function calculateCurrencyStrength({ observations, precision = 6 } = {}) {
  if (!plain(arguments[0] ?? {})) fail("INVALID_CURRENCY_STRENGTH_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(arguments[0] ?? {})) {
    if (!["observations", "precision"].includes(key)) fail("UNEXPECTED_CURRENCY_STRENGTH_FIELD", "Unexpected field: " + key + ".");
  }
  if (!Number.isInteger(precision) || precision < 0 || precision > 20) fail("INVALID_PRECISION", "precision must be an integer from 0 to 20.");
  if (!Array.isArray(observations) || observations.length < 2 || observations.length > 2000) {
    fail("INVALID_CURRENCY_STRENGTH_SERIES", "Provide 2 to 2000 FX pair observations.");
  }

  const currencies = new Map();
  const seenPairs = new Set();
  const rows = [];
  for (let i = 0; i < observations.length; i += 1) {
    if (!Object.hasOwn(observations, i)) fail("INVALID_CURRENCY_STRENGTH_SERIES", "Observations cannot be sparse.");
    const input = observations[i];
    if (!plain(input)) fail("INVALID_CURRENCY_STRENGTH_OBSERVATION", "Each observation must be a plain object.");
    for (const key of Object.keys(input)) {
      if (!["pair", "startPrice", "endPrice", "weight"].includes(key)) fail("UNEXPECTED_CURRENCY_STRENGTH_FIELD", "Unexpected observation field: " + key + ".");
    }
    const pair = currencyPair(input.pair);
    if (seenPairs.has(pair.symbol)) fail("DUPLICATE_FX_PAIR", "Each FX pair may appear only once in a strength calculation.");
    seenPairs.add(pair.symbol);
    const start = positive(input.startPrice, "startPrice");
    const end = positive(input.endPrice, "endPrice");
    const weight = input.weight === undefined ? Decimal.from("1") : positive(input.weight, "weight");
    const changePercent = end.subtract(start).divide(start, precision + 6).value.multiply("100");
    for (const code of [pair.base, pair.quote]) {
      if (!currencies.has(code)) currencies.set(code, { weighted: Decimal.from("0"), totalWeight: Decimal.from("0"), pairs: 0 });
    }
    const base = currencies.get(pair.base);
    base.weighted = base.weighted.add(changePercent.multiply(weight));
    base.totalWeight = base.totalWeight.add(weight);
    base.pairs += 1;
    const quote = currencies.get(pair.quote);
    quote.weighted = quote.weighted.subtract(changePercent.multiply(weight));
    quote.totalWeight = quote.totalWeight.add(weight);
    quote.pairs += 1;
    rows.push(Object.freeze({
      pair: pair.symbol, baseCurrency: pair.base, quoteCurrency: pair.quote,
      startPrice: start.toString(), endPrice: end.toString(), weight: weight.toString(),
      pairChangePercent: changePercent.divide("1", precision).value.toString()
    }));
  }
  if (currencies.size < 3) fail("INSUFFICIENT_CURRENCY_COVERAGE", "At least three distinct currencies across two or more pairs are required.");

  const ranked = [...currencies.entries()].map(([currency, data]) => ({
    currency,
    strengthScore: data.weighted.divide(data.totalWeight, precision).value.toString(),
    pairCoverage: data.pairs
  })).sort((a, b) => {
    const scoreA = Decimal.from(a.strengthScore);
    const scoreB = Decimal.from(b.strengthScore);
    const comparison = scoreB.compare(scoreA);
    return comparison || a.currency.localeCompare(b.currency);
  }).map((row, index) => Object.freeze({ rank: index + 1, ...row }));

  return Object.freeze({
    ok: true,
    method: "weighted-mean-pair-percentage-contribution",
    scoreUnit: "percentage points",
    precision,
    pairCount: rows.length,
    currencyCount: ranked.length,
    pairObservations: Object.freeze(rows),
    rankings: Object.freeze(ranked),
    interpretation: "Scores are relative to the supplied pair basket and observation window; they are not absolute currency values, forecasts, or trade recommendations.",
    trace: Object.freeze(["validate-input-and-pair-observations", "calculate-pair-percentage-changes", "allocate-base-and-quote-contributions", "aggregate-weighted-currency-scores", "rank-currencies"])
  });
}
