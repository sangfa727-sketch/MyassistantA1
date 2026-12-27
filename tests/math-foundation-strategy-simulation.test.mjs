import test from "node:test";
import assert from "node:assert/strict";
import { simulateTradingStrategyRisk } from "../lib/math-foundation/strategy-simulation.mjs";

const base = { winRatePercent: 45, averageWinR: 2, averageLossR: 1, costsR: 0.05, riskPercent: 1, tradeCount: 100, simulations: 500, seed: 12345 };

test("seeded simulation is reproducible and returns frozen bounded metrics", () => {
  const a = simulateTradingStrategyRisk(base);
  const b = simulateTradingStrategyRisk(base);
  assert.deepEqual(a, b);
  assert.equal(Object.isFrozen(a), true);
  assert.equal(Object.isFrozen(a.endingEquityMultiple), true);
  assert.equal(a.seed, 12345);
  assert.equal(a.simulations, 500);
  assert.ok(a.probabilityOfRuinPercent >= 0 && a.probabilityOfRuinPercent <= 100);
  assert.ok(a.endingEquityMultiple.p05 <= a.endingEquityMultiple.median);
  assert.ok(a.endingEquityMultiple.median <= a.endingEquityMultiple.p95);
});

test("zero win rate and 100 percent win rate follow deterministic outcome paths", () => {
  const allLoss = simulateTradingStrategyRisk({ ...base, winRatePercent: 0, tradeCount: 10, ruinDrawdownPercent: 99.9 });
  const allWin = simulateTradingStrategyRisk({ ...base, winRatePercent: 100, tradeCount: 10 });
  assert.equal(allLoss.endingEquityMultiple.median, allLoss.endingEquityMultiple.p05);
  assert.equal(allWin.endingEquityMultiple.p05, allWin.endingEquityMultiple.p95);
  assert.equal(allWin.probabilityOfRuinPercent, 0);
});

test("costs reduce expectancy and can turn an edge negative", () => {
  const noCosts = simulateTradingStrategyRisk({ ...base, costsR: 0 });
  const highCosts = simulateTradingStrategyRisk({ ...base, costsR: 1.1 });
  assert.ok(highCosts.netExpectancyR < noCosts.netExpectancyR);
  assert.equal(highCosts.profitableAfterCosts, false);
});

test("ruin threshold stops paths and reports full ruin probability for deterministic losses", () => {
  const result = simulateTradingStrategyRisk({ ...base, winRatePercent: 0, tradeCount: 100, riskPercent: 10, averageLossR: 1, costsR: 0, ruinDrawdownPercent: 20 });
  assert.equal(result.probabilityOfRuinPercent, 100);
  assert.ok(result.endingEquityMultiple.median <= 0.8);
});

test("validates unknown fields, malformed objects, unsafe ranges and non-positive equity factor", () => {
  assert.throws(() => simulateTradingStrategyRisk(null), /plain object/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, surprise: true }), /Unexpected.*field/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, tradeCount: 0 }), /tradeCount/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, simulations: 99 }), /simulations/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, tradeCount: 5000, simulations: 20000 }), /10000000/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, seed: 0 }), /seed/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, riskPercent: 10, averageLossR: 10 }), /non-positive/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, ruinDrawdownPercent: 100 }), /ruinDrawdownPercent/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, winRatePercent: NaN }), /finite/);
});

test("different seeds can produce different paths and trace documents methodology", () => {
  const a = simulateTradingStrategyRisk(base);
  const b = simulateTradingStrategyRisk({ ...base, seed: 54321 });
  assert.notDeepEqual(a.endingEquityMultiple, b.endingEquityMultiple);
  assert.match(a.interpretation, /not a forecast/);
  assert.equal(a.quantileMethod, "nearest-rank: sorted[ceil(p*n)-1]");
});


test("rejects hostile top-level getters without executing them", () => {
  let executed = false;
  const input = { ...base };
  Object.defineProperty(input, "winRatePercent", { enumerable: true, get() { executed = true; return 50; } });
  assert.throws(() => simulateTradingStrategyRisk(input), /data properties/);
  assert.equal(executed, false);
});

test("rejects symbol, non-enumerable, and unknown top-level properties", () => {
  const symbolInput = { ...base };
  Object.defineProperty(symbolInput, Symbol("hidden"), { value: true });
  assert.throws(() => simulateTradingStrategyRisk(symbolInput), /symbol/);
  const hiddenInput = { ...base };
  Object.defineProperty(hiddenInput, "hidden", { value: true });
  assert.throws(() => simulateTradingStrategyRisk(hiddenInput), /enumerable/);
  assert.throws(() => simulateTradingStrategyRisk({ ...base, extra: true }), /Unexpected/);
});
