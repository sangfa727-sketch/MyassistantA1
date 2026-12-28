import { MathFoundationError } from "./decimal.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

// Survival guidance foundation — decision support when lost or in danger.
//
// Core honesty rule: unknown directions are UNKNOWN, never "safe".
// A1 ranks known hazards and known goals, applies night/injury/water
// priorities, and recommends the lowest-risk action — including staying
// put and signalling, which is often the action that saves the life.

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}

export const STOP_PROTOCOL = Object.freeze([
  Object.freeze({ step: "stop", action: "Stop moving. Panic walking makes people more lost and injured." }),
  Object.freeze({ step: "think", action: "Recall last known point, time, direction travelled, landmarks passed." }),
  Object.freeze({ step: "observe", action: "Listen (water, voices, road), smell (smoke, water), look (light, smoke, high ground), check sun/stars for direction." }),
  Object.freeze({ step: "plan", action: "Decide: stay and signal, or move toward a known goal in daylight with marks left behind." }),
]);

const HAZARD_SEVERITY = Object.freeze({
  "predator": 5, "venomous-snake": 4, "cliff": 5, "deep-river": 4,
  "flood": 5, "fire": 5, "steep-slope": 3, "dense-thorn": 2,
  "swamp": 3, "unknown": 3,
});
const GOAL_VALUE = Object.freeze({
  "village": 5, "road": 5, "river": 3, "stream": 3, "high-ground": 2,
  "shelter": 4, "water-source": 4, "known-trail": 5,
});

/**
 * Rank directions from what is actually known. Each direction entry:
 * { bearingDegrees, known: [{type, distanceMeters}], unknown: boolean }
 * Unknown space carries risk weight — it is never scored as safe.
 */
export function hazardRouteDecision(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_SURVIVAL_INPUT", unexpectedCode: "UNEXPECTED_SURVIVAL_FIELD",
    allowedFields: ["directions", "isNight", "injured", "hasWater", "hasLight"],
    label: "route decision input",
  });
  const { directions, isNight = false, injured = false, hasWater = true, hasLight = false } = input;
  assertDenseDataArray(directions, { invalidCode: "INVALID_SURVIVAL_INPUT", label: "directions", maxLength: 36 });
  if (directions.length === 0) fail("INVALID_SURVIVAL_INPUT", "at least one direction is required.");

  const scored = directions.map((direction, index) => {
    assertPlainDataObject(direction, {
      invalidCode: "INVALID_SURVIVAL_INPUT", unexpectedCode: "UNEXPECTED_SURVIVAL_FIELD",
      allowedFields: ["bearingDegrees", "known"],
      label: "directions[" + index + "]",
    });
    const bearing = Number(direction.bearingDegrees);
    if (!Number.isFinite(bearing) || bearing < 0 || bearing > 360) {
      fail("INVALID_SURVIVAL_INPUT", "bearingDegrees must be between 0 and 360.");
    }
    const known = direction.known ?? [];
    assertDenseDataArray(known, { invalidCode: "INVALID_SURVIVAL_INPUT", label: "known", maxLength: 50 });
    let hazardScore = 0;
    let goalScore = 0;
    const notes = [];
    let hasKnown = known.length > 0;
    for (const item of known) {
      assertPlainDataObject(item, {
        invalidCode: "INVALID_SURVIVAL_INPUT", unexpectedCode: "UNEXPECTED_SURVIVAL_FIELD",
        allowedFields: ["type", "distanceMeters"],
        label: "known item",
      });
      const distance = Number(item.distanceMeters ?? 1000);
      if (!Number.isFinite(distance) || distance < 0) {
        fail("INVALID_SURVIVAL_INPUT", "distanceMeters must not be negative.");
      }
      const proximity = distance <= 100 ? 1 : distance <= 500 ? 0.7 : distance <= 2000 ? 0.4 : 0.2;
      if (HAZARD_SEVERITY[item.type] !== undefined) {
        hazardScore += HAZARD_SEVERITY[item.type] * proximity;
        notes.push("hazard: " + item.type);
      } else if (GOAL_VALUE[item.type] !== undefined) {
        goalScore += GOAL_VALUE[item.type] * proximity;
        notes.push("goal: " + item.type);
      } else {
        fail("INVALID_SURVIVAL_INPUT", "unknown feature type: " + item.type);
      }
    }
    // Unsurveyed direction: unknown is risk, not safety.
    const unknownRisk = hasKnown ? 0 : 3;
    if (!hasKnown) notes.push("unknown: not surveyed, treat as risk");
    const netScore = goalScore - hazardScore - unknownRisk;
    return Object.freeze({
      bearingDegrees: bearing,
      hazardScore: Math.round(hazardScore * 100) / 100,
      goalScore: Math.round(goalScore * 100) / 100,
      unknownRisk,
      netScore: Math.round(netScore * 100) / 100,
      notes: Object.freeze(notes),
    });
  }).sort((a, b) => b.netScore - a.netScore);

  const best = scored[0];
  let recommendation;
  let reason;
  if (isNight && !hasLight) {
    recommendation = "stay-and-signal";
    reason = "darkness without light: moving risks cliffs, snakes and deeper loss; fire/sound signals and wait for daylight";
  } else if (injured && best.netScore <= 0) {
    recommendation = "stay-and-signal";
    reason = "injured and no clearly beneficial direction: conserve energy, signal, treat injury";
  } else if (best.netScore > 0 && best.goalScore > 0) {
    recommendation = "move-toward-goal";
    reason = "known goal outweighs known hazards in this direction; move slowly, probe ground, leave marks";
  } else if (!hasWater) {
    recommendation = "seek-water-downhill";
    reason = "no water and no known goal: follow drainage downhill toward streams, marking the path";
  } else {
    recommendation = "stay-and-signal";
    reason = "no direction is known to be better; staying put keeps search area small";
  }

  return result({
    rankedDirections: Object.freeze(scored),
    recommendation,
    recommendedBearingDegrees: recommendation === "move-toward-goal" ? best.bearingDegrees : null,
    reason,
    immediateActions: Object.freeze([
      "do not run from animals; face, back away slowly, make yourself look large",
      "probe ground ahead with a stick for snakes and drops",
      "leave visible marks so you can return and rescuers can follow",
      "signal in threes: three shouts, three whistle blasts, three fires",
    ]),
    honesty: "unknown directions are scored as risk, never as safe; this ranks known information only",
  });
}

/** Survival priorities by time horizon (rule of 3s, practical form). */
export function survivalPriorities(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_SURVIVAL_INPUT", unexpectedCode: "UNEXPECTED_SURVIVAL_FIELD",
    allowedFields: ["bleeding", "exposureRisk", "hasWater", "hoursLost"],
    label: "survival priorities input",
  });
  const { bleeding = false, exposureRisk = false, hasWater = true, hoursLost = 0 } = input;
  const priorities = [];
  if (bleeding) priorities.push("stop bleeding first: direct pressure, elevate, tourniquet only for life-threatening limb bleeding");
  priorities.push("airway and breathing; treat shock: lie down, keep warm");
  if (exposureRisk) priorities.push("shelter from rain/wind/cold before anything else; wet + wind kills fastest");
  priorities.push("signal early and repeatedly while you have energy");
  if (!hasWater || hoursLost >= 12) priorities.push("find water: follow drainage downhill, morning dew, avoid stagnant pools; boil/filter if possible");
  priorities.push("fire for warmth, signalling and animal deterrence when safe to light");
  priorities.push("food last: people survive weeks without food, days without water");
  return result({
    priorities: Object.freeze(priorities),
    note: "general guidance, not medical advice; seek professional rescue/medical help whenever reachable",
  });
}

// Context matters: wilderness rules can be lethal in a conflict zone
// (a signal fire that summons rescuers in the forest marks a target
// under bombardment), and conflict rules waste energy in the forest.
// A1 must establish context before giving survival direction.

export const SURVIVAL_CONTEXTS = Object.freeze({
  wilderness: Object.freeze({
    label: "lost in forest/mountains",
    signalWithFire: true,
    stayPutAtNight: true,
    guidance: Object.freeze([
      "STOP protocol: stop, think, observe, plan",
      "signal in threes: shouts, whistle, fires",
      "follow drainage downhill toward streams and settlements",
      "do not run from animals; back away slowly",
    ]),
  }),
  conflict: Object.freeze({
    label: "armed conflict / bombardment area (civilian safety)",
    signalWithFire: false,
    stayPutAtNight: false,
    guidance: Object.freeze([
      "on explosion/artillery sound: drop flat immediately, cover head, mouth open against blast pressure",
      "seek hard cover: trench, ditch, solid wall corner, away from windows and glass",
      "never light signal fires or gather in crowds; stay away from military vehicles, bases and checkpoints",
      "never touch unexploded ordnance or mines; mark from a distance and avoid the area",
      "landmine awareness: stay on well-used paths, never shortcut through fields/forest edges/abandoned buildings",
      "warning signs: disturbed soil, tripwire at ankle height, unnatural piles of stones/branches, dead animals, local warning markers (sticks, cloth, painted stones)",
      "if you suspect you entered a mined area: STOP, do not turn around carelessly, retrace your exact footprints back out, warn others from a safe distance",
      "never probe, kick, burn or throw stones at a suspected mine/UXO; report location to local authorities/demining groups if reachable",
      "move only when firing stops, in short bounds between cover, low profile",
      "keep documents, water, phone charged; know the nearest shelter and escape route before you need it",
    ]),
  }),
  flood: Object.freeze({
    label: "flood / rising water",
    signalWithFire: true,
    stayPutAtNight: false,
    guidance: Object.freeze([
      "move to high ground immediately; never walk or drive through moving floodwater",
      "15cm of fast water can knock a person down; 60cm can float a car",
      "avoid drains, underpasses and riverbanks; watch for landslides on saturated slopes",
      "signal from high ground; do not re-enter flooded buildings until declared safe",
    ]),
  }),
  fire: Object.freeze({
    label: "building / wildfire",
    signalWithFire: false,
    stayPutAtNight: false,
    guidance: Object.freeze([
      "leave immediately; do not collect belongings; close doors behind you",
      "stay low under smoke; test doors with the back of the hand before opening",
      "wildfire: move perpendicular to wind/fire front toward cleared ground or water, never uphill ahead of flames",
      "call emergency services once outside; never re-enter",
    ]),
  }),
  earthquake: Object.freeze({
    label: "earthquake",
    signalWithFire: false,
    stayPutAtNight: false,
    guidance: Object.freeze([
      "drop, cover, hold on under sturdy furniture; away from windows and tall shelves",
      "do not run outside during shaking; after shaking, expect aftershocks",
      "check for gas leaks by smell only; no flames or switches if gas is suspected",
      "if trapped: tap pipes/walls in threes, conserve air and energy, shout only when rescuers are heard",
    ]),
  }),
});

/**
 * Context-aware safety guidance. If context is unknown, A1 asks first
 * instead of guessing — wrong-context advice can kill.
 */
export function contextSafetyGuidance(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_SURVIVAL_INPUT", unexpectedCode: "UNEXPECTED_SURVIVAL_FIELD",
    allowedFields: ["context"],
    label: "context safety input",
  });
  const context = input.context ?? "unknown";
  if (context === "unknown") {
    return result({
      context: "unknown",
      decision: "ask-context-first",
      question: "What is the danger: lost in nature, armed conflict/bombardment, flood, fire, or earthquake?",
      reason: "survival rules reverse between contexts (signal fire vs stay hidden); guessing the context is dangerous",
    });
  }
  const entry = SURVIVAL_CONTEXTS[context];
  if (!entry) fail("INVALID_SURVIVAL_INPUT", "context must be wilderness, conflict, flood, fire, earthquake or unknown.");
  return result({
    context,
    label: entry.label,
    signalWithFire: entry.signalWithFire,
    stayPutAtNight: entry.stayPutAtNight,
    guidance: entry.guidance,
    note: "general civilian safety guidance; follow local authorities and rescuers when reachable",
  });
}
