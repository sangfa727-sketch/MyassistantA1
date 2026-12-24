import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const CATEGORIES = ["spread", "commission", "swap", "slippage", "other"];
const safeKey = value => typeof value === "string" && /^[A-Za-z0-9._:-]{1,96}$/.test(value);
const absolute = value => value.compare("0") < 0 ? new Decimal(-value.coefficient, value.scale) : value;
const rounded = (value, precision) => value.divide("1", precision).value.toString();

/**
 * Aggregate already-converted per-trade cost components without recalculating them.
 * Positive amounts are debits; negative amounts are credits. Unique IDs and
 * deduplication keys prevent the same recorded component being counted twice.
 */
export function calculateFxTradeCostLedger(input = {}) {
  if (!plain(input)) fail("INVALID_FX_COST_LEDGER_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) if (!["accountCurrency", "components", "precision"].includes(key)) fail("UNEXPECTED_FX_COST_LEDGER_FIELD", "Unexpected field: " + key + ".");
  if (typeof input.accountCurrency !== "string" || !/^[A-Z]{3}$/.test(input.accountCurrency)) {
    fail("INVALID_FX_COST_LEDGER_CURRENCY", "accountCurrency must be a three-letter uppercase currency code.");
  }
  const precision = input.precision ?? 8;
  if (!Number.isInteger(precision) || precision < 0 || precision > 18) fail("INVALID_PRECISION", "precision must be an integer from 0 to 18.");
  const components = input.components;
  if (!Array.isArray(components) || components.length < 1 || components.length > 1000) {
    fail("INVALID_FX_COST_LEDGER_COMPONENTS", "components must contain 1 to 1000 entries.");
  }

  const ids = new Set();
  const deduplicationKeys = new Set();
  const totals = Object.fromEntries(CATEGORIES.map(category => [category, Decimal.from("0")]));
  let grossDebits = Decimal.from("0");
  let grossCredits = Decimal.from("0");
  let net = Decimal.from("0");
  const normalized = [];

  for (let index = 0; index < components.length; index += 1) {
    if (!Object.hasOwn(components, index)) fail("INVALID_FX_COST_LEDGER_COMPONENTS", "components cannot contain sparse entries.");
    const component = components[index];
    if (!plain(component)) fail("INVALID_FX_COST_LEDGER_COMPONENT", "Each component must be a plain object.");
    for (const key of Object.keys(component)) if (!["id", "deduplicationKey", "category", "amountAccount"].includes(key)) {
      fail("UNEXPECTED_FX_COST_LEDGER_COMPONENT_FIELD", "Unexpected component field: " + key + ".");
    }
    if (!safeKey(component.id) || ids.has(component.id)) fail("DUPLICATE_FX_COST_LEDGER_ID", "Each component id must be unique and use 1 to 96 safe characters.");
    if (!safeKey(component.deduplicationKey) || deduplicationKeys.has(component.deduplicationKey)) {
      fail("DUPLICATE_FX_COST_LEDGER_KEY", "Each deduplicationKey must be unique and use 1 to 96 safe characters.");
    }
    if (!CATEGORIES.includes(component.category)) fail("INVALID_FX_COST_LEDGER_CATEGORY", "category must be spread, commission, swap, slippage or other.");
    ids.add(component.id);
    deduplicationKeys.add(component.deduplicationKey);

    let amount;
    try {
      if (typeof component.amountAccount === "number" && !Number.isSafeInteger(component.amountAccount)) {
        fail("UNSAFE_FX_COST_LEDGER_NUMBER", "amountAccount must be a decimal string unless it is a safe integer.");
      }
      amount = Decimal.from(component.amountAccount);
    } catch (error) {
      if (error instanceof MathFoundationError && error.code !== "INVALID_DECIMAL") throw error;
      fail("INVALID_FX_COST_LEDGER_AMOUNT", "amountAccount must be a valid decimal.");
    }
    if (amount.scale > 18) fail("INVALID_FX_COST_LEDGER_AMOUNT_SCALE", "amountAccount supports at most 18 decimal places.");
    totals[component.category] = totals[component.category].add(amount);
    net = net.add(amount);
    if (amount.compare("0") > 0) grossDebits = grossDebits.add(amount);
    else if (amount.compare("0") < 0) grossCredits = grossCredits.add(absolute(amount));
    normalized.push(Object.freeze({
      id: component.id,
      deduplicationKey: component.deduplicationKey,
      category: component.category,
      amountAccount: amount.toString(),
      cashFlowType: amount.compare("0") > 0 ? "debit" : amount.compare("0") < 0 ? "credit" : "zero"
    }));
  }

  const categoryTotals = Object.freeze(Object.fromEntries(CATEGORIES.map(category => [category, rounded(totals[category], precision)])));
  return Object.freeze({
    ok: true,
    accountCurrency: input.accountCurrency,
    precision,
    componentCount: normalized.length,
    grossDebitsAccount: rounded(grossDebits, precision),
    grossCreditsAccount: rounded(grossCredits, precision),
    netCostAccount: rounded(net, precision),
    netCashFlowType: net.compare("0") > 0 ? "debit" : net.compare("0") < 0 ? "credit" : "zero",
    categoryTotalsAccount: categoryTotals,
    components: Object.freeze(normalized),
    methodology: Object.freeze({
      signConvention: "Positive amountAccount is a cost debit; negative amountAccount is a financing rebate, price improvement or other credit.",
      aggregation: "Amounts must already be converted to accountCurrency. This function aggregates; it does not recalculate spread, commission, swap, slippage or exchange rates.",
      deduplication: "Both id and deduplicationKey must be unique within this ledger input. Persisted callers must enforce idempotency across requests as well.",
      doubleCounting: "Do not include a spread or commission again if it is already embedded in a supplied execution-cost or fill amount."
    }),
    trace: Object.freeze(["validate-account-currency-and-component-array", "validate-unique-component-and-deduplication-keys", "validate-signed-account-currency-amounts", "aggregate-debits-credits-and-category-totals"])
  });
}
