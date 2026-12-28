import test from "node:test";
import assert from "node:assert/strict";
import {
  compassPoint, directionFromSun, shadowStickDirection, polarisLatitude,
  bearingAndDistance, deadReckoning,
} from "../lib/math-foundation/celestial-navigation.mjs";

test("compass points", () => {
  assert.equal(compassPoint(0), "north");
  assert.equal(compassPoint(90), "east");
  assert.equal(compassPoint(225), "southwest");
});

test("sun at solar noon in Myanmar is south, north behind", () => {
  const noon = directionFromSun({ solarTimeHours: 12, latitudeDegrees: 21 });
  assert.equal(noon.sunCompassPoint, "south");
  const morning = directionFromSun({ solarTimeHours: 6, latitudeDegrees: 21 });
  assert.equal(morning.sunCompassPoint, "east");
});

test("shadow stick line points east", () => {
  const result = shadowStickDirection({
    firstMark: { x: 0, y: 0 },
    secondMark: { x: 1, y: 0 },
  });
  assert.equal(result.eastTowardDegrees, "90");
  assert.equal(result.northTowardDegrees, "0");
});

test("polaris altitude equals latitude", () => {
  assert.equal(polarisLatitude({ altitudeDegrees: 21 }).latitudeDegrees, "21");
});

test("bearing Yangon to Mandalay is roughly north, about 570km", () => {
  const result = bearingAndDistance({
    fromLatitude: 16.84, fromLongitude: 96.17,
    toLatitude: 21.98, toLongitude: 96.08,
  });
  assert.ok(Number(result.bearingDegrees) < 10 || Number(result.bearingDegrees) > 350);
  assert.ok(Math.abs(Number(result.distanceKm) - 571) < 15);
});

test("dead reckoning 111km north adds about one degree latitude", () => {
  const result = deadReckoning({
    latitudeDegrees: 21, longitudeDegrees: 96, bearingDegrees: 0, distanceKm: 111.19,
  });
  assert.ok(Math.abs(Number(result.latitudeDegrees) - 22) < 0.05);
});
