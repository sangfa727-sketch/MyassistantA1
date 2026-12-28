import test from "node:test";
import assert from "node:assert/strict";
import { trajectoryFeatures, visionPresentationDecision } from "../lib/math-foundation/vision-inference.mjs";

test("pen trajectory features are measured exactly", () => {
  // A simple L-shaped stroke: right 3, down 4, over 2 seconds.
  const features = trajectoryFeatures({
    points: [
      { x: 0, y: 0, t: 0 },
      { x: 3, y: 0, t: 1 },
      { x: 3, y: 4, t: 2 },
    ],
  });
  assert.equal(features.pathLength, "7");
  assert.equal(features.displacement, "5");
  assert.equal(features.directionChanges, 1);
  assert.equal(features.boundingBox.width, "3");
});

test("high-confidence inference states with confidence shown", () => {
  const decision = visionPresentationDecision({
    hypotheses: [
      { label: "letter: က", confidence: 0.97 },
      { label: "letter: ခ", confidence: 0.02 },
    ],
  });
  assert.equal(decision.decision, "state-with-confidence");
});

test("uncertain inference presents candidates, low confidence asks", () => {
  assert.equal(
    visionPresentationDecision({
      hypotheses: [
        { label: "8", confidence: 0.7 },
        { label: "9", confidence: 0.25 },
      ],
    }).decision,
    "present-candidates",
  );
  assert.equal(
    visionPresentationDecision({ hypotheses: [{ label: "blurry object", confidence: 0.3 }] }).decision,
    "ask-or-retake",
  );
});

test("consequential domains never guess from vision alone", () => {
  for (const domain of ["money", "identity", "legal", "medical", "safety"]) {
    assert.equal(
      visionPresentationDecision({
        domain,
        hypotheses: [{ label: "amount 50000", confidence: 0.99 }],
      }).decision,
      "never-guess-ask-human",
      domain,
    );
  }
  assert.equal(
    visionPresentationDecision({
      domain: "money",
      verified: true,
      hypotheses: [{ label: "amount 50000", confidence: 0.99 }],
    }).decision,
    "state-as-fact",
  );
});
