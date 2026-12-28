import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateDewPoint,
  calculateMotion,
  calculatePressure,
  calculateSound,
  cameraGeometry,
  distanceFromImageSize,
  interpretGas,
  interpretLight,
  interpretSoil,
  kalmanStep,
  movingAverage,
  obstacleAvoidance,
  sensorsForPlatform,
  stoppingDistance,
  ultrasonicDistance,
  weighedPrice,
} from "../lib/math-foundation/science-sensors.mjs";

test("ultrasonic distance is temperature-corrected", () => {
  const warm = ultrasonicDistance({ echoTimeMicroseconds: 5800, temperatureC: 30 });
  assert.equal(warm.distanceCentimeters, "101.35");
  assert.equal(warm.reliable, true);
  const cold = ultrasonicDistance({ echoTimeMicroseconds: 5800, temperatureC: 0 });
  assert.ok(Number(cold.distanceMeters) < Number(warm.distanceMeters));
});

test("camera distance and geometry", () => {
  assert.equal(distanceFromImageSize({ realWidthMeters: "0.5", focalLengthPixels: 1000, pixelWidth: 250 }).distanceMeters, "2");
  const geometry = cameraGeometry({ focalLengthMm: 4, sensorWidthMm: 5.6, distanceMeters: 2 });
  assert.ok(Number(geometry.horizontalFovDegrees) > 60);
  assert.equal(geometry.coverageWidthMeters, "2.8");
});

test("motion, stopping distance and obstacle avoidance", () => {
  const motion = calculateMotion({ distanceMeters: 100, timeSeconds: 20, initialVelocityMps: 0, finalVelocityMps: 10 });
  assert.equal(motion.averageVelocityMps, "5");
  assert.equal(motion.averageVelocityKmh, "18");
  assert.equal(motion.accelerationMps2, "0.5");
  assert.equal(stoppingDistance({ speedMps: "1", reactionTimeSeconds: "0.2", decelerationMps2: "1" }).totalStoppingDistanceMeters, "0.7");
  assert.equal(obstacleAvoidance({ frontMeters: "3", leftMeters: "1", rightMeters: "1" }).action, "forward");
  assert.equal(obstacleAvoidance({ frontMeters: "0.1", leftMeters: "2", rightMeters: "2" }).action, "stop");
  assert.equal(obstacleAvoidance({ frontMeters: "0.4", leftMeters: "2", rightMeters: "0.5", speedMps: "0.5" }).action, "turn-left");
  assert.equal(obstacleAvoidance({ frontMeters: "0.4", leftMeters: "0.3", rightMeters: "0.3", speedMps: "0.5" }).action, "stop-and-scan");
});

test("light, sound, gas, pressure and dew point interpretation", () => {
  assert.equal(interpretLight({ lux: 500 }).level, "bright-indoor");
  assert.equal(interpretLight({ lux: 20000 }).suitableForPlantGrowth, true);
  const sound = calculateSound({ decibelsAtReference: 80, referenceDistanceMeters: 1, distanceMeters: 2 });
  assert.ok(Math.abs(Number(sound.decibelsAtDistance) - 73.98) < 0.01);
  assert.equal(interpretGas({ gas: "co", ppm: 60, warnPpm: 35, dangerPpm: 100 }).state, "warning");
  assert.equal(interpretGas({ gas: "co", ppm: 150, warnPpm: 35, dangerPpm: 100 }).action, "alert-and-ventilate");
  assert.equal(calculatePressure({ massKg: 10, areaSquareMeters: "0.01" }).pressureKilopascals, "9.8067");
  assert.ok(Number(calculateDewPoint({ temperatureC: 30, relativeHumidityPercent: 70 }).dewPointC) > 23);
});

test("soil interpretation gives plain guidance", () => {
  const soil = interpretSoil({ moisturePercent: 15, ph: "5.0", ecMsPerCm: 5, nitrogenMgKg: 10 });
  assert.equal(soil.moisture, "dry");
  assert.equal(soil.phLevel, "strongly-acidic");
  assert.equal(soil.salinity, "saline-risk");
  assert.equal(soil.npk.nitrogen, "low");
  assert.ok(soil.guidance.length >= 4);
  const good = interpretSoil({ moisturePercent: 55, ph: "6.8", ecMsPerCm: 1.2 });
  assert.equal(good.moisture, "moist-good");
  assert.equal(good.phLevel, "neutral-good");
});

test("signal smoothing, kalman fusion and weighed price", () => {
  assert.deepEqual(movingAverage({ values: [1, 2, 3, 4], window: 2 }).smoothed, ["1", "1.5", "2.5", "3.5"]);
  const fused = kalmanStep({ estimate: 10, estimateVariance: 1, measurement: 12, measurementVariance: 1 });
  assert.equal(fused.estimate, "11");
  assert.equal(weighedPrice({ weightKg: "1.5", pricePerKg: "8000" }).totalPrice, "12000");
});

test("sensor catalog covers phone, ESP32, Arduino and Raspberry Pi", () => {
  for (const platform of ["phone", "esp32", "arduino", "raspberry-pi"]) {
    assert.ok(sensorsForPlatform(platform).length >= 3, platform);
  }
  const senses = new Set(sensorsForPlatform("esp32").map((entry) => entry.sense));
  for (const sense of ["vision", "distance", "light", "sound", "smell-gas", "soil"]) {
    assert.ok(senses.has(sense), sense);
  }
});
