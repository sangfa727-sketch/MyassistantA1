import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject } from "./input-validation.mjs";

// Celestial & field navigation — finding direction and position in forest
// and mountains without instruments: sun, shadow stick, Polaris,
// Southern Cross, plus bearing/distance and dead reckoning between points.
// Every method states its accuracy limits; none replaces a real compass/GPS
// in an emergency, but together they keep a traveller oriented.

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function round(value, scale = 4) {
  return roundDecimal(Decimal.from(Number(value).toFixed(12)), scale, "half-away-from-zero").toString();
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}
const toRad = (degrees) => (degrees * Math.PI) / 180;
const toDeg = (radians) => (radians * 180) / Math.PI;
const normalizeBearing = (degrees) => ((degrees % 360) + 360) % 360;

const COMPASS_POINTS = Object.freeze([
  "north", "north-northeast", "northeast", "east-northeast",
  "east", "east-southeast", "southeast", "south-southeast",
  "south", "south-southwest", "southwest", "west-southwest",
  "west", "west-northwest", "northwest", "north-northwest",
]);

export function compassPoint(bearingDegrees) {
  const bearing = normalizeBearing(Number(bearingDegrees));
  if (!Number.isFinite(bearing)) fail("INVALID_NAVIGATION_INPUT", "bearing must be a number.");
  return COMPASS_POINTS[Math.round(bearing / 22.5) % 16];
}

function readNumber(input, field, { min = -Infinity, max = Infinity } = {}) {
  const value = Number(input[field]);
  if (!Number.isFinite(value) || value < min || value > max) {
    fail("INVALID_NAVIGATION_INPUT", field + " must be a number between " + min + " and " + max + ".");
  }
  return value;
}

/**
 * Direction from the sun and local time (watch method, northern hemisphere
 * approximation): at solar noon the sun is due south (north of tropics);
 * each hour from noon moves it about 15 degrees.
 */
export function directionFromSun(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_NAVIGATION_INPUT", unexpectedCode: "UNEXPECTED_NAVIGATION_FIELD",
    allowedFields: ["solarTimeHours", "latitudeDegrees"],
    label: "sun direction input",
  });
  const solarTime = readNumber(input, "solarTimeHours", { min: 0, max: 24 });
  const latitude = input.latitudeDegrees === undefined
    ? 21
    : readNumber(input, "latitudeDegrees", { min: -90, max: 90 });
  const hourAngle = (solarTime - 12) * 15;
  // Northern temperate: sun azimuth approx 180 + hourAngle.
  // Southern temperate: sun crosses north at noon: 0 - hourAngle... mirrored.
  const sunAzimuth = latitude >= 0
    ? normalizeBearing(180 + hourAngle)
    : normalizeBearing(0 - hourAngle);
  const northBearing = normalizeBearing(sunAzimuth + 180);
  return result({
    sunAzimuthDegrees: round(sunAzimuth, 1),
    sunCompassPoint: compassPoint(sunAzimuth),
    northIsTowardDegrees: round(northBearing, 1),
    guidance: latitude >= 0
      ? "face the sun; north is behind you at solar noon, rotating about 15 degrees per hour from noon"
      : "face the sun; north is toward the sun at solar noon in the southern hemisphere",
    accuracy: "rough (tens of degrees near tropics/midday); best morning and afternoon, away from noon",
  });
}

/**
 * Shadow-stick method: mark shadow tip, wait, mark again; the line from
 * first mark to second points east (northern hemisphere).
 */
export function shadowStickDirection(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_NAVIGATION_INPUT", unexpectedCode: "UNEXPECTED_NAVIGATION_FIELD",
    allowedFields: ["firstMark", "secondMark", "hemisphere"],
    label: "shadow stick input",
  });
  for (const field of ["firstMark", "secondMark"]) {
    assertPlainDataObject(input[field], {
      invalidCode: "INVALID_NAVIGATION_INPUT", unexpectedCode: "UNEXPECTED_NAVIGATION_FIELD",
      allowedFields: ["x", "y"],
      label: field,
    });
  }
  const hemisphere = input.hemisphere ?? "north";
  if (!["north", "south"].includes(hemisphere)) fail("INVALID_NAVIGATION_INPUT", "hemisphere must be north or south.");
  const dx = Number(input.secondMark.x) - Number(input.firstMark.x);
  const dy = Number(input.secondMark.y) - Number(input.firstMark.y);
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) {
    fail("INVALID_NAVIGATION_INPUT", "marks must be two different points; wait longer between marks.");
  }
  // In local ground coordinates (x east-ish arbitrary, y north-ish arbitrary
  // as laid out by the user), the mark line direction is east in the north.
  const lineAngle = toDeg(Math.atan2(dx, dy)); // bearing of first->second
  const eastBearing = hemisphere === "north" ? normalizeBearing(lineAngle) : normalizeBearing(lineAngle + 180);
  return result({
    eastTowardDegrees: round(eastBearing, 1),
    northTowardDegrees: round(normalizeBearing(eastBearing - 90), 1),
    method: "shadow tip moves west-to-east; first mark west, second mark east (northern hemisphere)",
    accuracy: "good to a few degrees with 15-30 minutes between marks on flat ground",
  });
}

/**
 * Polaris: its altitude above horizon approx equals observer latitude
 * (northern hemisphere); it sits almost due north.
 */
export function polarisLatitude(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_NAVIGATION_INPUT", unexpectedCode: "UNEXPECTED_NAVIGATION_FIELD",
    allowedFields: ["altitudeDegrees"],
    label: "polaris input",
  });
  const altitude = readNumber(input, "altitudeDegrees", { min: 0, max: 90 });
  return result({
    latitudeDegrees: round(altitude, 1),
    northBearingDegrees: "0",
    guidance: "find Polaris via the Big Dipper pointer stars; face it to face north; fist at arm's length is about 10 degrees",
    accuracy: "latitude within about 1 degree; Polaris is within 1 degree of true north",
  });
}

/** Southern Cross: extend the long axis 4.5x to find south celestial pole. */
export function southernCrossDirection() {
  return result({
    method: "extend the long axis of the Southern Cross (Acrux to Gacrux) 4.5 times its length; drop straight down to the horizon: that point is due south",
    southBearingDegrees: "180",
    accuracy: "a few degrees; confirm with the two pointer stars Alpha and Beta Centauri",
  });
}

/** Bearing and distance between two coordinates (haversine). */
export function bearingAndDistance(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_NAVIGATION_INPUT", unexpectedCode: "UNEXPECTED_NAVIGATION_FIELD",
    allowedFields: ["fromLatitude", "fromLongitude", "toLatitude", "toLongitude"],
    label: "bearing input",
  });
  const fromLat = readNumber(input, "fromLatitude", { min: -90, max: 90 });
  const fromLon = readNumber(input, "fromLongitude", { min: -180, max: 180 });
  const toLat = readNumber(input, "toLatitude", { min: -90, max: 90 });
  const toLon = readNumber(input, "toLongitude", { min: -180, max: 180 });
  const dLat = toRad(toLat - fromLat);
  const dLon = toRad(toLon - fromLon);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.sin(dLon / 2) ** 2;
  const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const y = Math.sin(dLon) * Math.cos(toRad(toLat));
  const x =
    Math.cos(toRad(fromLat)) * Math.sin(toRad(toLat)) -
    Math.sin(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.cos(dLon);
  const bearing = normalizeBearing(toDeg(Math.atan2(y, x)));
  return result({
    bearingDegrees: round(bearing, 1),
    compassPoint: compassPoint(bearing),
    distanceKm: round(distanceKm, 3),
    walkingHoursAt4Kmh: round(distanceKm / 4, 2),
    note: "straight-line distance; forest/mountain paths are longer and slower",
  });
}

/** Dead reckoning: new position estimate from bearing + distance walked. */
export function deadReckoning(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_NAVIGATION_INPUT", unexpectedCode: "UNEXPECTED_NAVIGATION_FIELD",
    allowedFields: ["latitudeDegrees", "longitudeDegrees", "bearingDegrees", "distanceKm"],
    label: "dead reckoning input",
  });
  const latitude = readNumber(input, "latitudeDegrees", { min: -90, max: 90 });
  const longitude = readNumber(input, "longitudeDegrees", { min: -180, max: 180 });
  const bearing = readNumber(input, "bearingDegrees", { min: 0, max: 360 });
  const distanceKm = readNumber(input, "distanceKm", { min: 0 });
  const angular = distanceKm / 6371;
  const lat1 = toRad(latitude);
  const lon1 = toRad(longitude);
  const brg = toRad(bearing);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(brg),
  );
  const lon2 = lon1 + Math.atan2(
    Math.sin(brg) * Math.sin(angular) * Math.cos(lat1),
    Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
  );
  return result({
    latitudeDegrees: round(toDeg(lat2), 6),
    longitudeDegrees: round(((toDeg(lon2) + 540) % 360) - 180, 6),
    note: "estimate only; error grows with distance, terrain and bearing error — re-fix by sun/stars/landmarks whenever possible",
  });
}
