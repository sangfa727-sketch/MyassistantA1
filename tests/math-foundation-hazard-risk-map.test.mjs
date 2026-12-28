import test from "node:test";
import assert from "node:assert/strict";
import { fuseHazardReadings, lowestRiskPath } from "../lib/math-foundation/hazard-risk-map.mjs";

test("sensor fusion raises risk on detection, lowers on clear readings", () => {
  const detected = fuseHazardReadings({
    priorRisk: 0.1,
    readings: [{ sensor: "metal-detector", detected: true, reliability: 0.9 }],
  });
  assert.ok(Number(detected.posteriorRisk) > 0.4);
  const cleared = fuseHazardReadings({
    priorRisk: 0.1,
    readings: [
      { sensor: "metal-detector", detected: false, reliability: 0.9 },
      { sensor: "ground-radar", detected: false, reliability: 0.85 },
    ],
  });
  assert.ok(Number(cleared.posteriorRisk) < 0.02);
  assert.match(cleared.honesty, /NOT safe/);
});

test("perfect reliability is rejected - no sensor is perfect", () => {
  assert.throws(
    () => fuseHazardReadings({ priorRisk: 0.1, readings: [{ sensor: "thermal", detected: false, reliability: 1 }] }),
    /never perfect/,
  );
});

test("lowest-risk path avoids the high-risk wall", () => {
  const grid = [
    [0.01, 0.9, 0.01],
    [0.01, 0.9, 0.01],
    [0.01, 0.01, 0.01],
  ];
  const result = lowestRiskPath({ riskGrid: grid, start: { x: 0, y: 0 }, goal: { x: 2, y: 0 } });
  assert.equal(result.found, true);
  assert.ok(Number(result.maxRiskOnPath) < 0.7);
});

test("fully blocked grid says do-not-proceed", () => {
  const grid = [
    [0.01, 0.95, 0.01],
    [0.95, 0.95, 0.95],
    [0.01, 0.95, 0.01],
  ];
  const result = lowestRiskPath({ riskGrid: grid, start: { x: 0, y: 0 }, goal: { x: 2, y: 2 } });
  assert.equal(result.found, false);
  assert.equal(result.recommendation, "do-not-proceed");
});
