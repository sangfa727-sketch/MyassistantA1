import test from "node:test";
import assert from "node:assert/strict";
import {
  solarPosition, moonPhase, terrainSlope, slopeRisk, mineralCandidates, oreGrade,
} from "../lib/math-foundation/earth-sky.mjs";

test("equator equinox noon: sun nearly overhead, 12h day", () => {
  const sun = solarPosition({ latitudeDegrees: 0, year: 2026, month: 3, day: 20, solarTimeHours: 12 });
  assert.ok(Number(sun.altitudeDegrees) > 85);
  assert.ok(Math.abs(Number(sun.dayLengthHours) - 12) < 0.2);
});

test("Myanmar latitude summer day is longer than winter day", () => {
  const summer = solarPosition({ latitudeDegrees: 21, year: 2026, month: 6, day: 21 });
  const winter = solarPosition({ latitudeDegrees: 21, year: 2026, month: 12, day: 21 });
  assert.ok(Number(summer.dayLengthHours) > Number(winter.dayLengthHours));
});

test("moon phase returns a named phase with illumination", () => {
  const moon = moonPhase({ year: 2026, month: 12, day: 29 });
  assert.ok(moon.phaseName.length > 0);
  assert.ok(Number(moon.illuminationPercent) >= 0 && Number(moon.illuminationPercent) <= 100);
});

test("slope bands and risk screening", () => {
  assert.equal(terrainSlope({ riseMeters: 1, runMeters: 100 }).band, "flat");
  assert.equal(terrainSlope({ riseMeters: 40, runMeters: 100 }).band, "very-steep");
  assert.equal(slopeRisk({ slopePercent: 35, rainfallMmPerDay: 120, vegetationCoverPercent: 5 }).level, "very-high");
  assert.equal(slopeRisk({ slopePercent: 3, rainfallMmPerDay: 5, vegetationCoverPercent: 90 }).level, "low");
});

test("mineral density gives candidates, gold-density sample ranks gold first", () => {
  const result = mineralCandidates({ massGrams: 193.2, volumeCm3: 10 });
  assert.equal(result.measuredDensityGPerCm3, "19.32");
  assert.equal(result.candidates[0].name, "gold");
  assert.match(result.honesty, /cannot prove/);
});

test("ore grade contained and recovered metal", () => {
  const result = oreGrade({ oreTonnes: 100, gradeGramsPerTonne: 2, recoveryPercent: 80 });
  assert.equal(result.containedMetalGrams, "200");
  assert.equal(result.recoveredMetalGrams, "160");
});
