import test from "node:test";
import assert from "node:assert/strict";
import { calculateFxTradeCostLedger } from "../lib/math-foundation/fx-trade-cost-ledger.mjs";

const components = [
  { id: "spread-1", deduplicationKey: "trade-1:spread", category: "spread", amountAccount: "12.50" },
  { id: "commission-1", deduplicationKey: "trade-1:commission", category: "commission", amountAccount: "7" },
  { id: "swap-1", deduplicationKey: "trade-1:swap", category: "swap", amountAccount: "-1.25" },
  { id: "slippage-1", deduplicationKey: "trade-1:slippage", category: "slippage", amountAccount: "2.5" }
];

test("aggregates signed FX trade costs into debit, credit, net and category totals", () => {
  const result = calculateFxTradeCostLedger({ accountCurrency: "USD", components });
  assert.equal(result.grossDebitsAccount, "22");
  assert.equal(result.grossCreditsAccount, "1.25");
  assert.equal(result.netCostAccount, "20.75");
  assert.equal(result.netCashFlowType, "debit");
  assert.deepEqual(result.categoryTotalsAccount, { spread: "12.5", commission: "7", swap: "-1.25", slippage: "2.5", other: "0" });
});

test("credits can exceed debits and a zero ledger is represented explicitly", () => {
  const credit = calculateFxTradeCostLedger({ accountCurrency: "USD", components: [
    { id: "rebate", deduplicationKey: "rebate-1", category: "other", amountAccount: "-10" }
  ] });
  assert.equal(credit.netCostAccount, "-10");
  assert.equal(credit.netCashFlowType, "credit");
  const zero = calculateFxTradeCostLedger({ accountCurrency: "USD", components: [
    { id: "zero", deduplicationKey: "zero-1", category: "spread", amountAccount: "0" }
  ] });
  assert.equal(zero.netCashFlowType, "zero");
});

test("supports exact decimal aggregation and configured output precision", () => {
  const result = calculateFxTradeCostLedger({ accountCurrency: "USD", precision: 2, components: [
    { id: "a", deduplicationKey: "a-1", category: "spread", amountAccount: "0.1" },
    { id: "b", deduplicationKey: "b-1", category: "spread", amountAccount: "0.2" }
  ] });
  assert.equal(result.netCostAccount, "0.3");
  assert.equal(result.categoryTotalsAccount.spread, "0.3");
});

test("rejects duplicate IDs and duplicate idempotency keys", () => {
  const item = { id: "x", deduplicationKey: "same", category: "spread", amountAccount: "1" };
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", components: [item, { ...item, id: "y" }] }), { code: "DUPLICATE_FX_COST_LEDGER_KEY" });
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", components: [item, { ...item, deduplicationKey: "other" }] }), { code: "DUPLICATE_FX_COST_LEDGER_ID" });
});

test("rejects malformed, sparse, excessive, unknown and unsafe component inputs", () => {
  assert.throws(() => calculateFxTradeCostLedger(null), { code: "INVALID_FX_COST_LEDGER_INPUT" });
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "usd", components }), { code: "INVALID_FX_COST_LEDGER_CURRENCY" });
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", components: [] }), { code: "INVALID_FX_COST_LEDGER_COMPONENTS" });
  const sparse = new Array(1);
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", components: sparse }), { code: "INVALID_FX_COST_LEDGER_COMPONENTS" });
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", components: [{ ...components[0], category: "tax" }] }), { code: "INVALID_FX_COST_LEDGER_CATEGORY" });
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", components: [{ ...components[0], amountAccount: "NaN" }] }), { code: "INVALID_FX_COST_LEDGER_AMOUNT" });
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", components: [{ ...components[0], amountAccount: 0.1 }] }), { code: "UNSAFE_FX_COST_LEDGER_NUMBER" });
  assert.throws(() => calculateFxTradeCostLedger({ accountCurrency: "USD", precision: 19, components }), { code: "INVALID_PRECISION" });
});

test("result is deterministic, immutable and input-safe", () => {
  const input = { accountCurrency: "USD", components: structuredClone(components) };
  const before = JSON.stringify(input);
  const first = calculateFxTradeCostLedger(input);
  assert.deepEqual(calculateFxTradeCostLedger(input), first);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.components), true);
  assert.equal(Object.isFrozen(first.components[0]), true);
  assert.equal(Object.isFrozen(first.categoryTotalsAccount), true);
});
