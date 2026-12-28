import test from "node:test";
import assert from "node:assert/strict";
import { hazardRouteDecision, survivalPriorities, STOP_PROTOCOL } from "../lib/math-foundation/survival-guidance.mjs";

test("tiger east, cliff north, river west, village south: go south", () => {
  const decision = hazardRouteDecision({
    directions: [
      { bearingDegrees: 90, known: [{ type: "predator", distanceMeters: 400 }] },
      { bearingDegrees: 0, known: [{ type: "cliff", distanceMeters: 200 }] },
      { bearingDegrees: 270, known: [{ type: "deep-river", distanceMeters: 300 }] },
      { bearingDegrees: 180, known: [{ type: "village", distanceMeters: 800 }] },
    ],
  });
  assert.equal(decision.recommendation, "move-toward-goal");
  assert.equal(decision.recommendedBearingDegrees, 180);
});

test("unknown direction is risk, never safe; night without light stays put", () => {
  const decision = hazardRouteDecision({
    isNight: true,
    hasLight: false,
    directions: [
      { bearingDegrees: 90, known: [] },
      { bearingDegrees: 180, known: [{ type: "village", distanceMeters: 800 }] },
    ],
  });
  assert.equal(decision.recommendation, "stay-and-signal");
  const unknown = decision.rankedDirections.find((d) => d.bearingDegrees === 90);
  assert.ok(unknown.unknownRisk > 0);
});

test("no known goal and no water: seek water downhill", () => {
  const decision = hazardRouteDecision({
    hasWater: false,
    directions: [{ bearingDegrees: 45, known: [] }],
  });
  assert.equal(decision.recommendation, "seek-water-downhill");
});

test("priorities: bleeding first, food last; STOP protocol exists", () => {
  const result = survivalPriorities({ bleeding: true, hasWater: false, hoursLost: 20 });
  assert.match(result.priorities[0], /bleeding/);
  assert.match(result.priorities[result.priorities.length - 1], /food last/);
  assert.equal(STOP_PROTOCOL.length, 4);
});

import { contextSafetyGuidance } from "../lib/math-foundation/survival-guidance.mjs";

test("context reverses rules: fire signals in wilderness, never in conflict", () => {
  assert.equal(contextSafetyGuidance({ context: "wilderness" }).signalWithFire, true);
  assert.equal(contextSafetyGuidance({ context: "conflict" }).signalWithFire, false);
  assert.equal(contextSafetyGuidance({ context: "unknown" }).decision, "ask-context-first");
  assert.equal(contextSafetyGuidance({}).decision, "ask-context-first");
});
