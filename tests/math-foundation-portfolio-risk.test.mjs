import test from "node:test";
import assert from "node:assert/strict";
import { calculatePortfolioRisk } from "../lib/math-foundation/portfolio-risk.mjs";

const sample = [
  { id: "EURUSD", weight: "0.6", returns: ["0.01", "-0.02", "0.015", "-0.03", "0.005"] },
  { id: "USDJPY", weight: "0.4", returns: ["-0.005", "0.01", "-0.01", "0.02", "-0.002"] }
];

test("portfolio risk aggregates weighted returns and reports empirical tail and drawdown metrics", () => {
  const result = calculatePortfolioRisk({ positions: sample, confidenceLevel: "0.8", precision: 6 });
  assert.equal(result.observationCount, 5);
  assert.equal(result.positionCount, 2);
  assert.equal(result.grossExposure, "1");
  assert.equal(result.netExposure, "1");
  assert.equal(result.portfolioReturns.length, 5);
  assert.ok(Number(result.historicalVaR) >= 0);
  assert.ok(Number(result.historicalExpectedShortfall) >= 0);
  assert.ok(Number(result.maxDrawdown) >= 0);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.portfolioReturns));
});

test("portfolio risk supports signed weights and reports gross versus net exposure", () => {
  const result = calculatePortfolioRisk({ positions: [
    { id: "long", weight: "0.75", returns: ["0.01", "-0.01", "0.02"] },
    { id: "hedge", weight: "-0.25", returns: ["-0.01", "0.01", "-0.02"] }
  ] });
  assert.equal(result.grossExposure, "1");
  assert.equal(result.netExposure, "0.5");
});

test("portfolio risk rejects misalignment, duplicate ids, sparse arrays and invalid returns", () => {
  assert.throws(() => calculatePortfolioRisk({ positions: [sample[0], { ...sample[1], returns: ["0", "0", "0"] }] }), { code: "MISALIGNED_PORTFOLIO_RETURNS" });
  assert.throws(() => calculatePortfolioRisk({ positions: [sample[0], { ...sample[1], id: "EURUSD" }] }), { code: "DUPLICATE_PORTFOLIO_POSITION" });
  assert.throws(() => calculatePortfolioRisk({ positions: [sample[0], { ...sample[1], returns: ["0", "0", "-1", "0", "0"] }] }), { code: "INVALID_PORTFOLIO_RETURN" });
  const sparse = new Array(3); sparse[0] = "0"; sparse[2] = "0";
  assert.throws(() => calculatePortfolioRisk({ positions: [
    { id: "A", weight: "0.5", returns: ["0", "0", "0"] },
    { id: "B", weight: "0.5", returns: sparse }
  ] }), { code: "INVALID_PORTFOLIO_RETURNS" });
});

test("portfolio risk validates confidence, weight and unexpected fields", () => {
  assert.throws(() => calculatePortfolioRisk({ positions: sample, confidenceLevel: "0.5" }), { code: "INVALID_CONFIDENCE_LEVEL" });
  assert.throws(() => calculatePortfolioRisk({ positions: [sample[0], { ...sample[1], weight: "0" }] }), { code: "INVALID_PORTFOLIO_WEIGHT" });
  assert.throws(() => calculatePortfolioRisk({ positions: sample, broker: "unknown" }), { code: "UNEXPECTED_PORTFOLIO_RISK_FIELD" });
});

test("portfolio risk remains bounded at maximum precision and long sample windows", () => {
  const returnsA = Array.from({ length: 1000 }, (_, i) => i % 2 ? "-0.000000000001" : "0.000000000002");
  const returnsB = Array.from({ length: 1000 }, (_, i) => i % 3 ? "0.000000000001" : "-0.000000000002");
  const result = calculatePortfolioRisk({ positions: [
    { id: "A", weight: "0.500000000001", returns: returnsA },
    { id: "B", weight: "0.499999999999", returns: returnsB }
  ], confidenceLevel: "0.975", precision: 12 });
  assert.equal(result.observationCount, 1000);
  assert.equal(result.precision, 12);
  assert.ok(Number(result.concentrationHHI) > 0);
});


test("portfolio risk rejects hostile top-level and nested getters before executing them", () => {
  let topLevelExecuted = false;
  const hostileInput = Object.defineProperty({}, "positions", {
    enumerable: true,
    get() { topLevelExecuted = true; return sample; }
  });
  assert.throws(() => calculatePortfolioRisk(hostileInput), { code: "INVALID_PORTFOLIO_RISK_INPUT" });
  assert.equal(topLevelExecuted, false);

  let nestedExecuted = false;
  const hostilePosition = Object.defineProperty({ weight: "0.5", returns: ["0", "0", "0"] }, "id", {
    enumerable: true,
    get() { nestedExecuted = true; return "A"; }
  });
  assert.throws(() => calculatePortfolioRisk({ positions: [hostilePosition, { id: "B", weight: "0.5", returns: ["0", "0", "0"] }] }), { code: "INVALID_PORTFOLIO_POSITION" });
  assert.equal(nestedExecuted, false);
});

test("portfolio risk rejects symbol, hidden, and unknown properties", () => {
  const withSymbol = { positions: sample, [Symbol("hidden")]: true };
  assert.throws(() => calculatePortfolioRisk(withSymbol), { code: "INVALID_PORTFOLIO_RISK_INPUT" });

  const withHidden = { positions: sample };
  Object.defineProperty(withHidden, "hidden", { value: true, enumerable: false });
  assert.throws(() => calculatePortfolioRisk(withHidden), { code: "INVALID_PORTFOLIO_RISK_INPUT" });

  const positionWithSymbol = { id: "A", weight: "0.5", returns: ["0", "0", "0"], [Symbol("hidden")]: true };
  assert.throws(() => calculatePortfolioRisk({ positions: [positionWithSymbol, { id: "B", weight: "0.5", returns: ["0", "0", "0"] }] }), { code: "INVALID_PORTFOLIO_POSITION" });
});

test("portfolio risk rejects arrays with accessors or custom properties", () => {
  const accessorReturns = ["0", "0", "0"];
  Object.defineProperty(accessorReturns, "1", { enumerable: true, get() { throw new Error("must not execute"); } });
  assert.throws(() => calculatePortfolioRisk({ positions: [
    { id: "A", weight: "0.5", returns: accessorReturns },
    { id: "B", weight: "0.5", returns: ["0", "0", "0"] }
  ] }), { code: "INVALID_PORTFOLIO_RETURNS" });

  const customPositions = [
    { id: "A", weight: "0.5", returns: ["0", "0", "0"] },
    { id: "B", weight: "0.5", returns: ["0", "0", "0"] }
  ];
  customPositions.extra = true;
  assert.throws(() => calculatePortfolioRisk({ positions: customPositions }), { code: "INVALID_PORTFOLIO_POSITIONS" });
});
