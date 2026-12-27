import test from "node:test";
import assert from "node:assert/strict";
import {
  calculatePositionSize,
  calculateTradeRiskReward,
  calculateTradeExpectancy
} from "../lib/math-foundation/trading-risk.mjs";

const cases = [
  {
    name: "position size",
    run: calculatePositionSize,
    valid: { accountEquity: "10000", riskPercent: "1", entryPrice: "1.1000", stopLossPrice: "1.0950", valuePerPriceUnit: "100000", direction: "long" }
  },
  {
    name: "trade risk/reward",
    run: calculateTradeRiskReward,
    valid: { entryPrice: "100", stopLossPrice: "95", takeProfitPrice: "110", direction: "long" }
  },
  {
    name: "trade expectancy",
    run: calculateTradeExpectancy,
    valid: { winRatePercent: "55", averageWinR: "2", averageLossR: "1" }
  }
];

for (const item of cases) {
  test(item.name + " rejects hostile top-level getters before executing them", () => {
    let executed = false;
    const input = Object.defineProperty({}, Object.keys(item.valid)[0], {
      enumerable: true,
      get() { executed = true; return item.valid[Object.keys(item.valid)[0]]; }
    });
    assert.throws(() => item.run(input), error => error.code === "INVALID_TRADING_RISK_INPUT");
    assert.equal(executed, false);
  });

  test(item.name + " rejects symbol and non-enumerable properties", () => {
    const withSymbol = { ...item.valid, [Symbol("hidden")]: "unexpected" };
    assert.throws(() => item.run(withSymbol), error => error.code === "INVALID_TRADING_RISK_INPUT");

    const withHidden = { ...item.valid };
    Object.defineProperty(withHidden, "hidden", { value: true, enumerable: false });
    assert.throws(() => item.run(withHidden), error => error.code === "INVALID_TRADING_RISK_INPUT");
  });

  test(item.name + " rejects unknown top-level fields", () => {
    assert.throws(() => item.run({ ...item.valid, unexpected: true }), error => error.code === "UNEXPECTED_TRADING_RISK_FIELD");
  });
}

test("trading risk calculations preserve existing valid outputs", () => {
  assert.equal(calculatePositionSize(cases[0].valid).riskAmount, "100");
  assert.equal(calculateTradeRiskReward(cases[1].valid).rewardToRisk, "2");
  assert.equal(calculateTradeExpectancy(cases[2].valid).netExpectancyR, "0.65");
});
