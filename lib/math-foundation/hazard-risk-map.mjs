import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

// Hazard risk mapping — sensor fusion into a risk map and lowest-risk path.
// Built for buried-hazard awareness (landmines/UXO) and general obstacle
// fields. Absolute honesty rule: output is RISK REDUCTION, never a safety
// guarantee. One undetected hazard can kill; clearance is specialist work.

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function round(value, scale = 4) {
  return roundDecimal(Decimal.from(Number(value).toFixed(12)), scale, "half-away-from-zero").toString();
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}

export const HAZARD_SENSOR_TYPES = Object.freeze({
  "metal-detector": Object.freeze({ detects: "metal content", weakness: "low-metal plastic mines, metal clutter false alarms" }),
  "ground-radar": Object.freeze({ detects: "buried objects incl plastic", weakness: "wet clay soil, cost, operator skill" }),
  "thermal": Object.freeze({ detects: "disturbed-soil temperature difference", weakness: "only at thermal crossover times, weather dependent" }),
  "chemical-vapor": Object.freeze({ detects: "explosive vapor traces", weakness: "wind, moisture, slow" }),
  "visual-signs": Object.freeze({ detects: "tripwires, disturbed soil, markers", weakness: "concealment, darkness" }),
});

/**
 * Bayesian fusion of sensor readings at one point.
 * Each reading: { sensor, detected: boolean, reliability: 0..1 }
 * Prior risk supplied by caller (area history). Returns posterior risk.
 */
export function fuseHazardReadings(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_HAZARD_INPUT", unexpectedCode: "UNEXPECTED_HAZARD_FIELD",
    allowedFields: ["priorRisk", "readings"],
    label: "hazard fusion input",
  });
  const prior = Number(input.priorRisk);
  if (!Number.isFinite(prior) || prior < 0 || prior > 1) {
    fail("INVALID_HAZARD_INPUT", "priorRisk must be between 0 and 1.");
  }
  assertDenseDataArray(input.readings, { invalidCode: "INVALID_HAZARD_INPUT", label: "readings", maxLength: 100 });
  let probability = prior;
  for (const [index, reading] of input.readings.entries()) {
    assertPlainDataObject(reading, {
      invalidCode: "INVALID_HAZARD_INPUT", unexpectedCode: "UNEXPECTED_HAZARD_FIELD",
      allowedFields: ["sensor", "detected", "reliability"],
      label: "readings[" + index + "]",
    });
    if (!HAZARD_SENSOR_TYPES[reading.sensor]) {
      fail("INVALID_HAZARD_INPUT", "unknown sensor type: " + reading.sensor);
    }
    const reliability = Number(reading.reliability);
    if (!Number.isFinite(reliability) || reliability <= 0 || reliability >= 1) {
      fail("INVALID_HAZARD_INPUT", "reliability must be between 0 and 1 (never perfect).");
    }
    // Likelihood ratio form: detected multiplies odds by r/(1-r),
    // not-detected multiplies by (1-r)/r.
    const odds = probability / Math.max(1e-12, 1 - probability);
    const ratio = reading.detected === true ? reliability / (1 - reliability) : (1 - reliability) / reliability;
    const newOdds = odds * ratio;
    probability = newOdds / (1 + newOdds);
  }
  const band = probability < 0.05 ? "lower-risk" : probability < 0.3 ? "uncertain" : probability < 0.7 ? "high-risk" : "very-high-risk";
  return result({
    priorRisk: round(prior, 4),
    posteriorRisk: round(probability, 4),
    band,
    honesty: "risk estimate only; lower-risk is NOT safe — sensors miss hazards, clearance is specialist work",
  });
}

/**
 * Lowest-risk path across a risk grid (Dijkstra; cost = risk of entering
 * each cell + small distance cost). Cells at/above blockThreshold are
 * treated as impassable. Returns path or explicit no-path.
 */
export function lowestRiskPath(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_HAZARD_INPUT", unexpectedCode: "UNEXPECTED_HAZARD_FIELD",
    allowedFields: ["riskGrid", "start", "goal", "blockThreshold"],
    label: "lowest risk path input",
  });
  const { riskGrid, start, goal } = input;
  const blockThreshold = input.blockThreshold === undefined ? 0.7 : Number(input.blockThreshold);
  assertDenseDataArray(riskGrid, { invalidCode: "INVALID_HAZARD_INPUT", label: "riskGrid", maxLength: 1000 });
  if (riskGrid.length === 0) fail("INVALID_HAZARD_INPUT", "riskGrid must not be empty.");
  let width = null;
  const grid = riskGrid.map((row, y) => {
    assertDenseDataArray(row, { invalidCode: "INVALID_HAZARD_INPUT", label: "riskGrid[" + y + "]", maxLength: 1000 });
    if (width === null) width = row.length;
    if (row.length !== width || width === 0) fail("INVALID_HAZARD_INPUT", "riskGrid rows must share one width.");
    return row.map((value) => {
      const risk = Number(value);
      if (!Number.isFinite(risk) || risk < 0 || risk > 1) {
        fail("INVALID_HAZARD_INPUT", "risk values must be between 0 and 1.");
      }
      return risk;
    });
  });
  const height = grid.length;
  for (const [label, point] of [["start", start], ["goal", goal]]) {
    assertPlainDataObject(point, {
      invalidCode: "INVALID_HAZARD_INPUT", unexpectedCode: "UNEXPECTED_HAZARD_FIELD",
      allowedFields: ["x", "y"],
      label,
    });
    if (!Number.isInteger(point.x) || !Number.isInteger(point.y) ||
        point.x < 0 || point.x >= width || point.y < 0 || point.y >= height) {
      fail("INVALID_HAZARD_INPUT", label + " is outside the grid.");
    }
  }

  const key = (x, y) => y * width + x;
  const dist = new Map([[key(start.x, start.y), 0]]);
  const previous = new Map();
  const visited = new Set();
  const queue = [{ x: start.x, y: start.y, cost: 0 }];
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const current = queue.shift();
    const currentKey = key(current.x, current.y);
    if (visited.has(currentKey)) continue;
    visited.add(currentKey);
    if (current.x === goal.x && current.y === goal.y) break;
    for (const [dx, dy] of directions) {
      const nx = current.x + dx;
      const ny = current.y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const cellRisk = grid[ny][nx];
      if (cellRisk >= blockThreshold && !(nx === goal.x && ny === goal.y)) continue;
      const stepCost = cellRisk * 10 + Math.hypot(dx, dy) * 0.01;
      const newCost = current.cost + stepCost;
      const nextKey = key(nx, ny);
      if (newCost < (dist.get(nextKey) ?? Infinity)) {
        dist.set(nextKey, newCost);
        previous.set(nextKey, currentKey);
        queue.push({ x: nx, y: ny, cost: newCost });
      }
    }
  }

  const goalKey = key(goal.x, goal.y);
  if (!dist.has(goalKey)) {
    return result({
      found: false,
      recommendation: "do-not-proceed",
      reason: "no path below the block threshold; wait for specialist clearance or choose another route entirely",
      honesty: "absence of a computed path is information; forcing a route through high risk is how people die",
    });
  }
  const path = [];
  let cursor = goalKey;
  while (cursor !== undefined) {
    path.push(Object.freeze({ x: cursor % width, y: Math.floor(cursor / width) }));
    if (cursor === key(start.x, start.y)) break;
    cursor = previous.get(cursor);
  }
  path.reverse();
  const maxRiskOnPath = Math.max(...path.map((point) => grid[point.y][point.x]));
  const meanRiskOnPath = path.reduce((total, point) => total + grid[point.y][point.x], 0) / path.length;
  return result({
    found: true,
    path: Object.freeze(path),
    steps: path.length - 1,
    maxRiskOnPath: round(maxRiskOnPath, 4),
    meanRiskOnPath: round(meanRiskOnPath, 4),
    honesty: "lowest-risk path, NOT a safe path; move only if movement is unavoidable, slowly, probing, in single file on the exact line",
  });
}
