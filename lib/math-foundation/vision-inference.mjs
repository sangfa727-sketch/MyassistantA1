import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

// Vision inference contract — how A1 may conclude things from what it sees.
//
// Modern vision models can infer a great deal from motion and context:
// even the letters someone is writing, from pen-tip trajectory alone.
// That power is probabilistic. This contract keeps A1 honest:
//   observation (what was actually seen)
//   -> hypotheses (ranked candidates, each with confidence)
//   -> presentation decision (state, suggest, ask, or refuse to guess)
// A guess is never presented as fact, and consequential conclusions
// (money, identity, legal/medical) are never made from inference alone.

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function round(value, scale = 4) {
  return roundDecimal(Decimal.from(Number(value).toFixed(12)), scale, "half-away-from-zero").toString();
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}

/**
 * Features of a tracked point trajectory (e.g. pen tip, fingertip, object)
 * over time: path length, displacement, speed profile and direction
 * changes. These are the raw facts a sequence model reads letters or
 * gestures from; computed here exactly from the tracked points.
 */
export function trajectoryFeatures(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_VISION_INPUT", unexpectedCode: "UNEXPECTED_VISION_FIELD",
    allowedFields: ["points"],
    label: "trajectory input",
  });
  assertDenseDataArray(input.points, { invalidCode: "INVALID_VISION_INPUT", label: "points", maxLength: 100000 });
  if (input.points.length < 2) fail("INVALID_VISION_INPUT", "trajectory needs at least 2 points.");
  const points = input.points.map((point, index) => {
    assertPlainDataObject(point, {
      invalidCode: "INVALID_VISION_INPUT", unexpectedCode: "UNEXPECTED_VISION_FIELD",
      allowedFields: ["x", "y", "t"],
      label: "points[" + index + "]",
    });
    const x = Number(point.x), y = Number(point.y), t = Number(point.t);
    if (![x, y, t].every(Number.isFinite)) fail("INVALID_VISION_INPUT", "points need finite x, y, t.");
    return { x, y, t };
  });
  for (let i = 1; i < points.length; i += 1) {
    if (points[i].t < points[i - 1].t) fail("INVALID_VISION_INPUT", "point timestamps must not go backwards.");
  }

  let pathLength = 0;
  let directionChanges = 0;
  let previousAngle = null;
  let maxSpeed = 0;
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    const segment = Math.hypot(dx, dy);
    pathLength += segment;
    const dt = points[i].t - points[i - 1].t;
    if (dt > 0) maxSpeed = Math.max(maxSpeed, segment / dt);
    if (segment > 0) {
      const angle = Math.atan2(dy, dx);
      if (previousAngle !== null) {
        let diff = Math.abs(angle - previousAngle);
        if (diff > Math.PI) diff = 2 * Math.PI - diff;
        if (diff > Math.PI / 3) directionChanges += 1; // sharper than 60 degrees
      }
      previousAngle = angle;
    }
  }
  const duration = points[points.length - 1].t - points[0].t;
  const displacement = Math.hypot(
    points[points.length - 1].x - points[0].x,
    points[points.length - 1].y - points[0].y,
  );
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return result({
    pointCount: points.length,
    durationSeconds: round(duration, 4),
    pathLength: round(pathLength, 4),
    displacement: round(displacement, 4),
    averageSpeed: duration > 0 ? round(pathLength / duration, 4) : "0",
    maxSpeed: round(maxSpeed, 4),
    directionChanges,
    boundingBox: Object.freeze({
      width: round(Math.max(...xs) - Math.min(...xs), 4),
      height: round(Math.max(...ys) - Math.min(...ys), 4),
    }),
  });
}

const CONSEQUENTIAL_DOMAINS = Object.freeze(["money", "identity", "legal", "medical", "safety"]);

/**
 * Decide how an inference may be presented.
 * - verified observation: may be stated as fact
 * - high confidence, low stakes: state with confidence shown
 * - medium confidence: present ranked candidates, ask/confirm
 * - low confidence or consequential domain: never guess; ask or refuse
 */
export function visionPresentationDecision(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_VISION_INPUT", unexpectedCode: "UNEXPECTED_VISION_FIELD",
    allowedFields: ["hypotheses", "domain", "verified"],
    label: "vision decision input",
  });
  const { hypotheses, domain = "general", verified = false } = input;
  assertDenseDataArray(hypotheses, { invalidCode: "INVALID_VISION_INPUT", label: "hypotheses", maxLength: 100 });
  if (hypotheses.length === 0) fail("INVALID_VISION_INPUT", "at least one hypothesis is required.");
  const ranked = hypotheses.map((hypothesis, index) => {
    assertPlainDataObject(hypothesis, {
      invalidCode: "INVALID_VISION_INPUT", unexpectedCode: "UNEXPECTED_VISION_FIELD",
      allowedFields: ["label", "confidence", "evidence"],
      label: "hypotheses[" + index + "]",
    });
    if (typeof hypothesis.label !== "string" || !hypothesis.label.trim()) {
      fail("INVALID_VISION_INPUT", "hypothesis needs a label.");
    }
    const confidence = Number(hypothesis.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      fail("INVALID_VISION_INPUT", "confidence must be between 0 and 1.");
    }
    return Object.freeze({
      label: hypothesis.label.trim(),
      confidence: round(confidence, 4),
      evidence: hypothesis.evidence ?? null,
    });
  }).sort((a, b) => Number(b.confidence) - Number(a.confidence));

  const top = ranked[0];
  const topConfidence = Number(top.confidence);
  const margin = ranked.length > 1 ? topConfidence - Number(ranked[1].confidence) : topConfidence;
  const consequential = CONSEQUENTIAL_DOMAINS.includes(domain);

  let decision;
  let reason;
  if (verified === true) {
    decision = "state-as-fact";
    reason = "independently verified observation";
  } else if (consequential) {
    decision = "never-guess-ask-human";
    reason = domain + " conclusions are never made from vision inference alone";
  } else if (topConfidence >= 0.95 && margin >= 0.2) {
    decision = "state-with-confidence";
    reason = "high confidence with clear margin; confidence must be shown";
  } else if (topConfidence >= 0.6) {
    decision = "present-candidates";
    reason = "plausible but not certain; show ranked candidates and confirm";
  } else {
    decision = "ask-or-retake";
    reason = "confidence too low; ask the human or capture a better view";
  }

  return result({
    domain,
    consequential,
    rankedHypotheses: Object.freeze(ranked),
    topConfidence: top.confidence,
    margin: round(margin, 4),
    decision,
    reason,
    honesty: "inference is probability, not observation; guesses are labelled guesses",
  });
}
