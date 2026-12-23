import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fields = (value, allowed, label) => {
  if (!plain(value)) fail("INVALID_MACD_INPUT", label + " must be a plain object.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail("UNEXPECTED_MACD_FIELD", "Unexpected " + label + " field: " + key + ".");
};
const positiveInteger = (value, field, max) => {
  if (!Number.isInteger(value) || value < 1 || value > max) fail("INVALID_MACD_PERIOD", field + " must be an integer from 1 to " + max + ".");
};
const display = (value, precision) => value.divide("1", precision).value.toString();
const average = values => values.reduce((sum, value) => sum.add(value), Decimal.from("0")).divide(String(values.length), 12).value;

function emaSeries(values, period) {
  const alpha = Decimal.from("2").divide(String(period + 1), 12).value;
  const rows = [{ index: period - 1, value: average(values.slice(0, period)) }];
  let previous = rows[0].value;
  for (let i = period; i < values.length; i += 1) {
    const step = values[i].subtract(previous).multiply(alpha).divide("1", 12).value;
    previous = step.add(previous).divide("1", 12).value;
    rows.push({ index: i, value: previous });
  }
  return rows;
}

/** Calculate the classic EMA-based MACD, signal line and histogram from ordered closes. */
export function calculateMACD(input = {}) {
  fields(input, ["closes", "fastPeriod", "slowPeriod", "signalPeriod", "precision"], "input");
  const { closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9, precision = 8 } = input;
  positiveInteger(fastPeriod, "fastPeriod", 500);
  positiveInteger(slowPeriod, "slowPeriod", 500);
  positiveInteger(signalPeriod, "signalPeriod", 500);
  if (fastPeriod >= slowPeriod) fail("INVALID_MACD_PERIOD_ORDER", "fastPeriod must be smaller than slowPeriod.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) fail("INVALID_PRECISION", "precision must be an integer from 0 to 12.");
  if (!Array.isArray(closes) || closes.length < slowPeriod + signalPeriod - 1 || closes.length > 5000) {
    fail("INVALID_MACD_SERIES", "Provide at least slowPeriod + signalPeriod - 1 and at most 5000 closing prices.");
  }
  for (let i = 0; i < closes.length; i += 1) if (!Object.hasOwn(closes, i)) fail("INVALID_MACD_SERIES", "Closing-price series cannot be sparse.");
  const prices = closes.map(value => {
    const price = Decimal.from(value);
    if (price.compare("0") <= 0) fail("INVALID_MACD_PRICE", "Closing prices must be greater than zero.");
    if (price.scale > 6) fail("INVALID_MACD_PRICE_SCALE", "Closing prices may contain at most 6 decimal places for guarded EMA calculations.");
    return price;
  });

  const fast = emaSeries(prices, fastPeriod);
  const slow = emaSeries(prices, slowPeriod);
  const slowByIndex = new Map(slow.map(row => [row.index, row.value]));
  const macdRows = fast.filter(row => slowByIndex.has(row.index)).map(row => ({
    index: row.index,
    macd: row.value.subtract(slowByIndex.get(row.index))
  }));
  const signalInput = macdRows.map(row => row.macd);
  const signalRows = emaSeries(signalInput, signalPeriod);
  const rows = signalRows.map((row, i) => {
    const source = macdRows[row.index];
    const histogram = source.macd.subtract(row.value);
    return Object.freeze({
      index: source.index,
      macd: display(source.macd, precision),
      signal: display(row.value, precision),
      histogram: display(histogram, precision),
      momentum: histogram.compare("0") > 0 ? "bullish" : histogram.compare("0") < 0 ? "bearish" : "neutral",
      zeroLine: source.macd.compare("0") > 0 ? "above-zero" : source.macd.compare("0") < 0 ? "below-zero" : "at-zero"
    });
  });
  const latest = rows[rows.length - 1];
  const latestSignal = signalRows[signalRows.length - 1];
  const latestMacd = macdRows[latestSignal.index].macd;
  const latestDiff = latestMacd.subtract(latestSignal.value);
  const previousSignal = signalRows.length > 1 ? signalRows[signalRows.length - 2] : null;
  const previousDiff = previousSignal ? macdRows[previousSignal.index].macd.subtract(previousSignal.value) : null;
  const crossover = !previousSignal ? "insufficient-history" :
    latestDiff.compare("0") > 0 && previousDiff.compare("0") <= 0 ? "bullish-crossover" :
    latestDiff.compare("0") < 0 && previousDiff.compare("0") >= 0 ? "bearish-crossover" : "no-crossover";
  return Object.freeze({
    ok: true,
    indicator: "MACD",
    method: "EMA(fast) - EMA(slow), with EMA signal line",
    fastPeriod,
    slowPeriod,
    signalPeriod,
    observations: closes.length,
    value: latest.macd,
    signal: latest.signal,
    histogram: latest.histogram,
    momentum: latest.momentum,
    zeroLine: latest.zeroLine,
    crossover,
    series: Object.freeze(rows),
    interpretation: "MACD summarizes historical momentum and EMA relationships. Crossovers and histogram changes can lag price; they are not forecasts or standalone trade signals.",
    trace: Object.freeze(["validate-periods-and-close-series", "calculate-fast-and-slow-ema-with-sma-seeds", "derive-macd-line", "calculate-signal-ema", "derive-histogram-momentum-and-crossover"])
  });
}
