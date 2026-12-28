import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject } from "./input-validation.mjs";

// Earth & sky foundation: astronomy, terrain/geology basics, minerals.
// Pure mathematics from date, location and measured values — no sensors
// required. Mineral identification returns candidates, never a certain
// claim from density alone (honesty contract).

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function round(value, scale = 4) {
  return roundDecimal(Decimal.from(Number(value).toFixed(12)), scale, "half-away-from-zero").toString();
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}
const toRad = (degrees) => (degrees * Math.PI) / 180;
const toDeg = (radians) => (radians * 180) / Math.PI;

function readNumber(input, field, { min = -Infinity, max = Infinity } = {}) {
  const value = Number(input[field]);
  if (!Number.isFinite(value) || value < min || value > max) {
    fail("INVALID_EARTH_SKY_INPUT", field + " must be a number between " + min + " and " + max + ".");
  }
  return value;
}

function dayOfYear(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    fail("INVALID_EARTH_SKY_INPUT", "invalid calendar date.");
  }
  const start = Date.UTC(year, 0, 0);
  return Math.floor((date - start) / 86400000);
}

/**
 * Solar position and day length (standard solar geometry approximation,
 * accurate to a few minutes — labelled approximation, not ephemeris).
 * Inputs: latitude, date, local solar time hour (0-24).
 */
export function solarPosition(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_EARTH_SKY_INPUT", unexpectedCode: "UNEXPECTED_EARTH_SKY_FIELD",
    allowedFields: ["latitudeDegrees", "year", "month", "day", "solarTimeHours"],
    label: "solar position input",
  });
  const latitude = readNumber(input, "latitudeDegrees", { min: -90, max: 90 });
  const year = readNumber(input, "year", { min: 1900, max: 2200 });
  const month = readNumber(input, "month", { min: 1, max: 12 });
  const day = readNumber(input, "day", { min: 1, max: 31 });
  const solarTime = input.solarTimeHours === undefined ? 12 : readNumber(input, "solarTimeHours", { min: 0, max: 24 });

  const n = dayOfYear(year, month, day);
  // Solar declination (Cooper's formula).
  const declination = 23.45 * Math.sin(toRad((360 / 365) * (284 + n)));
  const hourAngle = 15 * (solarTime - 12);
  const sinAltitude =
    Math.sin(toRad(latitude)) * Math.sin(toRad(declination)) +
    Math.cos(toRad(latitude)) * Math.cos(toRad(declination)) * Math.cos(toRad(hourAngle));
  const altitude = toDeg(Math.asin(Math.max(-1, Math.min(1, sinAltitude))));
  const cosAzimuth =
    (Math.sin(toRad(declination)) - Math.sin(toRad(altitude)) * Math.sin(toRad(latitude))) /
    (Math.cos(toRad(altitude)) * Math.cos(toRad(latitude)) || 1);
  let azimuth = toDeg(Math.acos(Math.max(-1, Math.min(1, cosAzimuth))));
  if (hourAngle > 0) azimuth = 360 - azimuth;

  // Sunrise/sunset hour angle; polar day/night handled explicitly.
  const cosSunrise = -Math.tan(toRad(latitude)) * Math.tan(toRad(declination));
  let dayLengthHours;
  let polar = null;
  if (cosSunrise < -1) { dayLengthHours = 24; polar = "polar-day"; }
  else if (cosSunrise > 1) { dayLengthHours = 0; polar = "polar-night"; }
  else dayLengthHours = (2 * toDeg(Math.acos(cosSunrise))) / 15;

  return result({
    declinationDegrees: round(declination, 2),
    altitudeDegrees: round(altitude, 2),
    azimuthDegrees: round(azimuth, 2),
    dayLengthHours: round(dayLengthHours, 2),
    sunriseSolarTime: polar ? null : round(12 - dayLengthHours / 2, 2),
    sunsetSolarTime: polar ? null : round(12 + dayLengthHours / 2, 2),
    polar,
    note: "solar geometry approximation (minutes-level), local solar time not clock time",
  });
}

/** Moon phase from date (synodic month from a known new moon). */
export function moonPhase(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_EARTH_SKY_INPUT", unexpectedCode: "UNEXPECTED_EARTH_SKY_FIELD",
    allowedFields: ["year", "month", "day"],
    label: "moon phase input",
  });
  const year = readNumber(input, "year", { min: 1900, max: 2200 });
  const month = readNumber(input, "month", { min: 1, max: 12 });
  const day = readNumber(input, "day", { min: 1, max: 31 });
  dayOfYear(year, month, day);
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14);
  const synodicDays = 29.53058867;
  const ageDays = ((Date.UTC(year, month - 1, day) - knownNewMoon) / 86400000) % synodicDays;
  const age = ageDays < 0 ? ageDays + synodicDays : ageDays;
  const illumination = (1 - Math.cos((2 * Math.PI * age) / synodicDays)) / 2;
  const phaseName =
    age < 1.85 ? "new" :
    age < 5.54 ? "waxing-crescent" :
    age < 9.23 ? "first-quarter" :
    age < 12.92 ? "waxing-gibbous" :
    age < 16.61 ? "full" :
    age < 20.30 ? "waning-gibbous" :
    age < 23.99 ? "last-quarter" :
    age < 27.68 ? "waning-crescent" : "new";
  return result({
    ageDays: round(age, 2),
    illuminationPercent: round(illumination * 100, 1),
    phaseName,
    note: "mean synodic approximation; exact phase times vary by hours",
  });
}

/** Terrain slope from rise/run, with farming/building guidance bands. */
export function terrainSlope(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_EARTH_SKY_INPUT", unexpectedCode: "UNEXPECTED_EARTH_SKY_FIELD",
    allowedFields: ["riseMeters", "runMeters"],
    label: "terrain slope input",
  });
  const rise = readNumber(input, "riseMeters");
  const run = readNumber(input, "runMeters", { min: 0.000001 });
  const slopePercent = (Math.abs(rise) / run) * 100;
  const angle = toDeg(Math.atan(Math.abs(rise) / run));
  const band =
    slopePercent < 2 ? "flat" :
    slopePercent < 8 ? "gentle" :
    slopePercent < 15 ? "moderate" :
    slopePercent < 30 ? "steep" : "very-steep";
  const guidance = {
    flat: "suitable for most farming and building; check drainage",
    gentle: "good for farming; contour planting helps keep soil",
    moderate: "terracing or contour rows recommended; erosion watch",
    steep: "terracing needed for crops; landslide risk rises when saturated",
    "very-steep": "avoid building/clearing; high erosion and landslide risk",
  }[band];
  return result({
    slopePercent: round(slopePercent, 2),
    angleDegrees: round(angle, 2),
    band,
    guidance,
  });
}

/** Basic landslide/erosion risk from slope, rainfall and vegetation cover. */
export function slopeRisk(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_EARTH_SKY_INPUT", unexpectedCode: "UNEXPECTED_EARTH_SKY_FIELD",
    allowedFields: ["slopePercent", "rainfallMmPerDay", "vegetationCoverPercent"],
    label: "slope risk input",
  });
  const slope = readNumber(input, "slopePercent", { min: 0, max: 500 });
  const rain = readNumber(input, "rainfallMmPerDay", { min: 0, max: 2000 });
  const cover = readNumber(input, "vegetationCoverPercent", { min: 0, max: 100 });
  let score = 0;
  score += slope < 8 ? 0 : slope < 15 ? 1 : slope < 30 ? 2 : 3;
  score += rain < 20 ? 0 : rain < 50 ? 1 : rain < 100 ? 2 : 3;
  score += cover > 70 ? 0 : cover > 40 ? 1 : cover > 15 ? 2 : 3;
  const level = score <= 2 ? "low" : score <= 5 ? "moderate" : score <= 7 ? "high" : "very-high";
  return result({
    score,
    level,
    note: "screening estimate only; real assessment needs soil type, geology and site inspection",
  });
}

export const MINERAL_REFERENCE = Object.freeze([
  Object.freeze({ name: "quartz", densityGPerCm3: 2.65, mohsHardness: 7 }),
  Object.freeze({ name: "calcite", densityGPerCm3: 2.71, mohsHardness: 3 }),
  Object.freeze({ name: "feldspar", densityGPerCm3: 2.6, mohsHardness: 6 }),
  Object.freeze({ name: "mica", densityGPerCm3: 2.85, mohsHardness: 2.5 }),
  Object.freeze({ name: "pyrite (fool's gold)", densityGPerCm3: 5.0, mohsHardness: 6.5 }),
  Object.freeze({ name: "hematite (iron ore)", densityGPerCm3: 5.26, mohsHardness: 6 }),
  Object.freeze({ name: "magnetite (iron ore)", densityGPerCm3: 5.17, mohsHardness: 6 }),
  Object.freeze({ name: "copper", densityGPerCm3: 8.96, mohsHardness: 3 }),
  Object.freeze({ name: "silver", densityGPerCm3: 10.49, mohsHardness: 2.5 }),
  Object.freeze({ name: "lead", densityGPerCm3: 11.34, mohsHardness: 1.5 }),
  Object.freeze({ name: "gold", densityGPerCm3: 19.32, mohsHardness: 2.5 }),
  Object.freeze({ name: "jadeite (jade)", densityGPerCm3: 3.34, mohsHardness: 6.5 }),
  Object.freeze({ name: "corundum (ruby/sapphire)", densityGPerCm3: 4.0, mohsHardness: 9 }),
  Object.freeze({ name: "diamond", densityGPerCm3: 3.52, mohsHardness: 10 }),
]);

/**
 * Mineral candidates from measured density (mass/volume) and optional
 * hardness. Returns ranked candidates — density alone never proves identity.
 */
export function mineralCandidates(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_EARTH_SKY_INPUT", unexpectedCode: "UNEXPECTED_EARTH_SKY_FIELD",
    allowedFields: ["massGrams", "volumeCm3", "mohsHardness"],
    label: "mineral input",
  });
  const mass = readNumber(input, "massGrams", { min: 0.000001 });
  const volume = readNumber(input, "volumeCm3", { min: 0.000001 });
  const hardness = input.mohsHardness === undefined
    ? null
    : readNumber(input, "mohsHardness", { min: 1, max: 10 });
  const density = mass / volume;
  const candidates = MINERAL_REFERENCE
    .map((mineral) => {
      const densityDiffPercent = Math.abs(mineral.densityGPerCm3 - density) / mineral.densityGPerCm3 * 100;
      const hardnessDiff = hardness === null ? 0 : Math.abs(mineral.mohsHardness - hardness);
      return {
        name: mineral.name,
        referenceDensity: mineral.densityGPerCm3,
        mohsHardness: mineral.mohsHardness,
        densityDiffPercent: round(densityDiffPercent, 2),
        score: densityDiffPercent + hardnessDiff * 10,
      };
    })
    .filter((candidate) => Number(candidate.densityDiffPercent) <= 15)
    .sort((a, b) => a.score - b.score)
    .slice(0, 5)
    .map(({ score, ...candidate }) => Object.freeze(candidate));
  return result({
    measuredDensityGPerCm3: round(density, 3),
    candidates: Object.freeze(candidates),
    honesty: "candidates only: density/hardness cannot prove mineral identity; assay or expert test required for value decisions",
  });
}

/** Ore grade: metal content per tonne and recovered metal estimate. */
export function oreGrade(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_EARTH_SKY_INPUT", unexpectedCode: "UNEXPECTED_EARTH_SKY_FIELD",
    allowedFields: ["oreTonnes", "gradeGramsPerTonne", "recoveryPercent"],
    label: "ore grade input",
  });
  const oreTonnes = readNumber(input, "oreTonnes", { min: 0.000001 });
  const grade = readNumber(input, "gradeGramsPerTonne", { min: 0 });
  const recovery = input.recoveryPercent === undefined
    ? 100
    : readNumber(input, "recoveryPercent", { min: 0, max: 100 });
  const containedGrams = oreTonnes * grade;
  const recoveredGrams = containedGrams * recovery / 100;
  return result({
    containedMetalGrams: round(containedGrams, 2),
    recoveredMetalGrams: round(recoveredGrams, 2),
    recoveredMetalKg: round(recoveredGrams / 1000, 4),
    note: "estimate from stated grade/recovery; real yield needs assay and processing tests",
  });
}
