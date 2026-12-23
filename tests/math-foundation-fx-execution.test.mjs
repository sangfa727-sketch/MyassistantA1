import test from "node:test";
import assert from "node:assert/strict";
import { analyzeFxExecutionQuality } from "../lib/math-foundation/fx-execution.mjs";

test("FX execution quality measures adverse buy and sell slippage in account currency", () => {
  const result = analyzeFxExecutionQuality({
    pair: "EURUSD", accountCurrency: "USD", quoteToAccountRate: "1",
    fills: [
      { id: "buy-1", side: "buy", referencePrice: "1.1000", fillPrice: "1.1002", baseUnits: "100000", pipSize: "0.0001" },
      { id: "sell-1", side: "sell", referencePrice: "1.1000", fillPrice: "1.0998", baseUnits: "100000", pipSize: "0.0001" }
    ]
  });
  assert.equal(result.weightedAverageSlippagePips, "2");
  assert.equal(result.grossAdverseSlippageCostAccount, "40");
  assert.equal(result.grossPriceImprovementBenefitAccount, "0");
  assert.equal(result.netSlippageCostAccount, "40");
  assert.equal(result.executionQuality, "net-adverse");
});

test("FX execution quality recognizes price improvement and offsets net slippage", () => {
  const result = analyzeFxExecutionQuality({
    pair: "GBPJPY", accountCurrency: "USD", quoteToAccountRate: "0.0067",
    fills: [
      { id: "a", side: "buy", referencePrice: "190.00", fillPrice: "189.99", baseUnits: "100000", pipSize: "0.01" },
      { id: "b", side: "sell", referencePrice: "190.00", fillPrice: "190.01", baseUnits: "100000", pipSize: "0.01" }
    ]
  });
  assert.equal(result.priceImprovedFillCount, 2);
  assert.equal(result.grossPriceImprovementBenefitAccount, "13.4");
  assert.equal(result.netSlippageCostAccount, "-13.4");
  assert.equal(result.executionQuality, "net-price-improved");
});

test("FX execution quality supports mixed outcomes, weighted fills and at-reference fills", () => {
  const result = analyzeFxExecutionQuality({
    pair: "EUR/USD", accountCurrency: "USD", quoteToAccountRate: "1",
    fills: [
      { id: "1", side: "buy", referencePrice: "1.0000", fillPrice: "1.0001", baseUnits: "100000", pipSize: "0.0001" },
      { id: "2", side: "buy", referencePrice: "1.0000", fillPrice: "1.0000", baseUnits: "50000", pipSize: "0.0001" },
      { id: "3", side: "sell", referencePrice: "1.0000", fillPrice: "1.0001", baseUnits: "50000", pipSize: "0.0001" }
    ]
  });
  assert.equal(result.adverseFillCount, 1);
  assert.equal(result.atReferenceFillCount, 1);
  assert.equal(result.priceImprovedFillCount, 1);
  assert.equal(result.weightedAverageSlippagePips, "0.25");
  assert.equal(result.netSlippageCostAccount, "5");
});

test("FX execution quality rejects missing rates, invalid sides, duplicate IDs and sparse fills", () => {
  const fill = { id: "x", side: "buy", referencePrice: "1", fillPrice: "1.1", baseUnits: "100", pipSize: "0.01" };
  assert.throws(() => analyzeFxExecutionQuality({ pair: "EURUSD", accountCurrency: "USD", fills: [fill] }), { code: "INVALID_EXECUTION_VALUE" });
  assert.throws(() => analyzeFxExecutionQuality({ pair: "EURUSD", accountCurrency: "USD", quoteToAccountRate: "1", fills: [{ ...fill, side: "hold" }] }), { code: "INVALID_EXECUTION_SIDE" });
  assert.throws(() => analyzeFxExecutionQuality({ pair: "EURUSD", accountCurrency: "USD", quoteToAccountRate: "1", fills: [fill, fill] }), { code: "INVALID_EXECUTION_FILL_ID" });
  const sparse = []; sparse.length = 1;
  assert.throws(() => analyzeFxExecutionQuality({ pair: "EURUSD", accountCurrency: "USD", quoteToAccountRate: "1", fills: sparse }), { code: "INVALID_EXECUTION_FILLS" });
});

test("FX execution quality rejects malformed objects, currencies and unexpected fields", () => {
  assert.throws(() => analyzeFxExecutionQuality(null), { code: "INVALID_EXECUTION_INPUT" });
  assert.throws(() => analyzeFxExecutionQuality({ pair: "eurusd", accountCurrency: "USD", quoteToAccountRate: "1", fills: [] }), { code: "INVALID_EXECUTION_PAIR" });
  assert.throws(() => analyzeFxExecutionQuality({ pair: "EURUSD", accountCurrency: "usd", quoteToAccountRate: "1", fills: [] }), { code: "INVALID_EXECUTION_CURRENCY" });
  assert.throws(() => analyzeFxExecutionQuality({ pair: "EURUSD", accountCurrency: "USD", quoteToAccountRate: "1", fills: [], surprise: true }), { code: "UNEXPECTED_EXECUTION_FIELD" });
  assert.throws(() => analyzeFxExecutionQuality({ pair: "EURUSD", accountCurrency: "USD", quoteToAccountRate: "1", fills: [{ id: "x", side: "buy", referencePrice: "0", fillPrice: "1", baseUnits: "1", pipSize: "0.1" }] }), { code: "INVALID_EXECUTION_VALUE" });
});
