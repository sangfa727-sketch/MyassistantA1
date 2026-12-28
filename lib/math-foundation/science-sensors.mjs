import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

// Science & sensor foundation — A1's senses, as deterministic calculation.
//
// Phase added 2026-12-29: image (vision), sound, smell (gas), light,
// velocity/motion, touch/pressure, distance, and agricultural soil
// measurement. Target hardware: phone first, and ESP32 / Arduino /
// Raspberry Pi 4-5 with attached sensors — so A1 can see, hear, measure,
// avoid obstacles, and help with camera-based accounting/commerce and
// education.
//
// This module is the calculation layer only: sensor drivers, camera/ML
// models and device firmware connect later and feed raw readings in;
// every physical quantity is computed here exactly, never guessed.

const fail = (code, message) => { throw new MathFoundationError(code, message); };
// Sensor readings arrive as JS numbers from hardware; convert via string
// so float readings are accepted in this physical-measurement domain
// (money domains keep the strict decimal-string rule).
function toDecimal(value) {
  return typeof value === "number" && Number.isFinite(value)
    ? Decimal.from(String(value))
    : Decimal.from(value);
}
function num(value, name) {
  return toDecimal(value);
}
function nonNegative(value, name) {
  const amount = toDecimal(value);
  if (amount.compare("0") < 0) fail("INVALID_SCIENCE_INPUT", name + " cannot be negative.");
  return amount;
}
function positive(value, name) {
  const amount = nonNegative(value, name);
  if (amount.compare("0") === 0) fail("INVALID_SCIENCE_INPUT", name + " must be above zero.");
  return amount;
}
function round(value, scale = 4) {
  return roundDecimal(value, scale, "half-away-from-zero").toString();
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}
function inputObject(input, allowed, label) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_SCIENCE_INPUT", unexpectedCode: "UNEXPECTED_SCIENCE_FIELD",
    allowedFields: allowed, label,
  });
  return input;
}

// Physical constants used below (SI).
export const SCIENCE_CONSTANTS = Object.freeze({
  speedOfSoundAt20CMps: "343", // m/s, dry air at 20°C; temperature-corrected in code
  speedOfLightMps: "299792458",
  gravityMps2: "9.80665",
});

// ---- Distance (အကွာအဝေး) -------------------------------------------------

/** Ultrasonic distance (HC-SR04 style): distance = speed of sound × echo time / 2, temperature-corrected. */
export function ultrasonicDistance(input = {}) {
  inputObject(input, ["echoTimeMicroseconds", "temperatureC"], "ultrasonic input");
  const echoUs = positive(input.echoTimeMicroseconds, "echoTimeMicroseconds");
  const tempC = input.temperatureC === undefined ? Decimal.from("20") : num(input.temperatureC, "temperatureC");
  // speed of sound ≈ 331.3 + 0.606 × T(°C)  m/s
  const speed = Decimal.from("331.3").add(Decimal.from("0.606").multiply(tempC));
  const seconds = echoUs.divide("1000000", 12).value;
  const meters = speed.multiply(seconds).divide("2", 12).value;
  return result({
    distanceMeters: round(meters, 4),
    distanceCentimeters: round(meters.multiply("100"), 2),
    speedOfSoundMps: round(speed, 2),
    reliable: meters.compare("0.02") >= 0 && meters.compare("4") <= 0,
    note: "HC-SR04 class sensors are reliable roughly 2cm-4m; outside that, treat as no echo.",
  });
}

/** Distance from a known object size in a camera image (pinhole model). */
export function distanceFromImageSize(input = {}) {
  inputObject(input, ["realWidthMeters", "focalLengthPixels", "pixelWidth"], "image distance input");
  const realWidth = positive(input.realWidthMeters, "realWidthMeters");
  const focal = positive(input.focalLengthPixels, "focalLengthPixels");
  const pixels = positive(input.pixelWidth, "pixelWidth");
  const meters = realWidth.multiply(focal).divide(pixels, 12).value;
  return result({ distanceMeters: round(meters, 4) });
}

/** Camera field of view and real-world size covered at a distance. */
export function cameraGeometry(input = {}) {
  inputObject(input, ["focalLengthMm", "sensorWidthMm", "distanceMeters"], "camera geometry input");
  const focal = positive(input.focalLengthMm, "focalLengthMm");
  const sensorWidth = positive(input.sensorWidthMm, "sensorWidthMm");
  const distance = positive(input.distanceMeters, "distanceMeters");
  // FOV = 2*atan(sensorWidth/(2*focal)); coverage = distance * sensorWidth / focal
  const halfAngle = Math.atan(Number(sensorWidth.toString()) / (2 * Number(focal.toString())));
  const fovDegrees = (2 * halfAngle * 180) / Math.PI;
  const coverage = distance.multiply(sensorWidth).divide(focal, 12).value;
  return result({
    horizontalFovDegrees: round(Decimal.from(String(fovDegrees)), 2),
    coverageWidthMeters: round(coverage, 4),
  });
}

// ---- Motion: velocity, acceleration (အရှိန်အဟုန်) ---------------------------

export function calculateMotion(input = {}) {
  inputObject(input, ["distanceMeters", "timeSeconds", "initialVelocityMps", "finalVelocityMps"], "motion input");
  const time = positive(input.timeSeconds, "timeSeconds");
  const out = { timeSeconds: time.toString() };
  if (input.distanceMeters !== undefined) {
    const distance = nonNegative(input.distanceMeters, "distanceMeters");
    const velocity = distance.divide(time, 12).value;
    out.averageVelocityMps = round(velocity, 4);
    out.averageVelocityKmh = round(velocity.multiply("3.6"), 4);
  }
  if (input.initialVelocityMps !== undefined && input.finalVelocityMps !== undefined) {
    const v0 = num(input.initialVelocityMps, "initialVelocityMps");
    const v1 = num(input.finalVelocityMps, "finalVelocityMps");
    const acceleration = v1.subtract(v0).divide(time, 12).value;
    out.accelerationMps2 = round(acceleration, 4);
    out.accelerationG = round(acceleration.divide(SCIENCE_CONSTANTS.gravityMps2, 12).value, 4);
  }
  if (out.averageVelocityMps === undefined && out.accelerationMps2 === undefined) {
    fail("INVALID_SCIENCE_INPUT", "Provide distanceMeters and/or initial+final velocity.");
  }
  return result(out);
}

/** Stopping distance for a moving robot/vehicle: reaction + braking. */
export function stoppingDistance(input = {}) {
  inputObject(input, ["speedMps", "reactionTimeSeconds", "decelerationMps2"], "stopping input");
  const speed = nonNegative(input.speedMps, "speedMps");
  const reaction = nonNegative(input.reactionTimeSeconds ?? "0.2", "reactionTimeSeconds");
  const deceleration = positive(input.decelerationMps2, "decelerationMps2");
  const reactionDistance = speed.multiply(reaction);
  const brakingDistance = speed.multiply(speed).divide(deceleration.multiply("2"), 12).value;
  return result({
    reactionDistanceMeters: round(reactionDistance, 4),
    brakingDistanceMeters: round(brakingDistance, 4),
    totalStoppingDistanceMeters: round(reactionDistance.add(brakingDistance), 4),
  });
}

// ---- Light (အလင်း) -----------------------------------------------------------

/** Illuminance classification and exposure guidance from a lux reading (BH1750 class). */
export function interpretLight(input = {}) {
  inputObject(input, ["lux"], "light input");
  const lux = nonNegative(input.lux, "lux");
  const value = Number(lux.toString());
  const level =
    value < 1 ? "dark" :
    value < 50 ? "dim-indoor" :
    value < 300 ? "indoor" :
    value < 1000 ? "bright-indoor" :
    value < 10000 ? "overcast-outdoor" :
    value < 50000 ? "daylight" : "direct-sunlight";
  return result({
    lux: lux.toString(),
    level,
    suitableForCameraReading: value >= 100,
    suitableForPlantGrowth: value >= 10000,
  });
}

// ---- Sound (အသံ) -------------------------------------------------------------

/** Sound pressure level and distance attenuation (inverse square, -6dB per doubling). */
export function calculateSound(input = {}) {
  inputObject(input, ["decibelsAtReference", "referenceDistanceMeters", "distanceMeters"], "sound input");
  const db = num(input.decibelsAtReference, "decibelsAtReference");
  const reference = positive(input.referenceDistanceMeters ?? 1, "referenceDistanceMeters");
  const distance = positive(input.distanceMeters, "distanceMeters");
  const ratio = Number(distance.toString()) / Number(reference.toString());
  const attenuated = Number(db.toString()) - 20 * Math.log10(ratio);
  const level =
    attenuated < 30 ? "quiet" :
    attenuated < 60 ? "conversation" :
    attenuated < 85 ? "loud" :
    attenuated < 100 ? "very-loud-hearing-risk-over-time" : "dangerous";
  return result({
    decibelsAtDistance: round(Decimal.from(String(attenuated)), 2),
    level,
    hearingRisk: attenuated >= 85,
  });
}

// ---- Smell / gas (အနံ့) -------------------------------------------------------

/** Gas sensor reading (MQ-series class): ppm with threshold interpretation. Calibration is caller-supplied. */
export function interpretGas(input = {}) {
  inputObject(input, ["gas", "ppm", "warnPpm", "dangerPpm"], "gas input");
  const ppm = nonNegative(input.ppm, "ppm");
  if (typeof input.gas !== "string" || !input.gas.trim()) fail("INVALID_SCIENCE_INPUT", "gas name is required (e.g. co, lpg, smoke, ammonia).");
  const warn = positive(input.warnPpm, "warnPpm");
  const danger = positive(input.dangerPpm, "dangerPpm");
  if (danger.compare(warn) <= 0) fail("INVALID_SCIENCE_INPUT", "dangerPpm must be above warnPpm.");
  const state = ppm.compare(danger) >= 0 ? "danger" : ppm.compare(warn) >= 0 ? "warning" : "normal";
  return result({
    gas: input.gas.trim(),
    ppm: ppm.toString(),
    state,
    action: state === "danger" ? "alert-and-ventilate" : state === "warning" ? "warn-and-monitor" : "none",
    note: "MQ-class sensors need per-device calibration and warm-up; thresholds are caller-supplied safety policy.",
  });
}

// ---- Touch / pressure / environment (အထိအတွေ့) --------------------------------

/** Force/pressure from a load cell or FSR: pressure = force / area. */
export function calculatePressure(input = {}) {
  inputObject(input, ["forceNewtons", "areaSquareMeters", "massKg"], "pressure input");
  const area = positive(input.areaSquareMeters, "areaSquareMeters");
  let force;
  if (input.forceNewtons !== undefined) force = nonNegative(input.forceNewtons, "forceNewtons");
  else if (input.massKg !== undefined) force = nonNegative(input.massKg, "massKg").multiply(SCIENCE_CONSTANTS.gravityMps2);
  else fail("INVALID_SCIENCE_INPUT", "Provide forceNewtons or massKg.");
  const pascals = force.divide(area, 12).value;
  return result({
    forceNewtons: round(force, 4),
    pressurePascals: round(pascals, 2),
    pressureKilopascals: round(pascals.divide("1000", 12).value, 4),
  });
}

/** Dew point and absolute humidity from temperature + relative humidity (DHT/BME class). */
export function calculateDewPoint(input = {}) {
  inputObject(input, ["temperatureC", "relativeHumidityPercent"], "dew point input");
  const temp = Number(num(input.temperatureC, "temperatureC").toString());
  const rh = Number(nonNegative(input.relativeHumidityPercent, "relativeHumidityPercent").toString());
  if (rh <= 0 || rh > 100) fail("INVALID_SCIENCE_INPUT", "relativeHumidityPercent must be above 0 and at most 100.");
  // Magnus formula
  const a = 17.27, b = 237.7;
  const alpha = (a * temp) / (b + temp) + Math.log(rh / 100);
  const dewPoint = (b * alpha) / (a - alpha);
  return result({
    temperatureC: String(temp),
    relativeHumidityPercent: String(rh),
    dewPointC: round(Decimal.from(String(dewPoint)), 2),
    condensationRisk: temp - dewPoint < 2,
  });
}

// ---- Agriculture: soil (စိုက်ပျိုးရေး မြေဓာတ်) -----------------------------------

/**
 * Soil measurement interpretation: moisture, pH, electrical conductivity
 * (salinity/fertility proxy) and NPK levels, with plain-language guidance.
 * Thresholds are general agronomy ranges; crop-specific targets are
 * caller-supplied policy.
 */
export function interpretSoil(input = {}) {
  inputObject(input, ["moisturePercent", "ph", "ecMsPerCm", "nitrogenMgKg", "phosphorusMgKg", "potassiumMgKg", "soilTemperatureC"], "soil input");
  const out = {};
  const guidance = [];
  if (input.moisturePercent !== undefined) {
    const moisture = nonNegative(input.moisturePercent, "moisturePercent");
    if (moisture.compare("100") > 0) fail("INVALID_SCIENCE_INPUT", "moisturePercent cannot exceed 100.");
    const value = Number(moisture.toString());
    out.moisture = value < 20 ? "dry" : value < 40 ? "slightly-dry" : value <= 70 ? "moist-good" : value <= 85 ? "wet" : "saturated";
    if (out.moisture === "dry") guidance.push("water soon: soil is dry for most crops");
    if (out.moisture === "saturated") guidance.push("drainage check: roots need oxygen, saturated soil suffocates them");
  }
  if (input.ph !== undefined) {
    const ph = nonNegative(input.ph, "ph");
    if (ph.compare("14") > 0) fail("INVALID_SCIENCE_INPUT", "ph cannot exceed 14.");
    const value = Number(ph.toString());
    out.phLevel = value < 5.5 ? "strongly-acidic" : value < 6.5 ? "slightly-acidic" : value <= 7.5 ? "neutral-good" : value <= 8.5 ? "alkaline" : "strongly-alkaline";
    if (value < 5.5) guidance.push("consider lime: strongly acidic soil locks up nutrients");
    if (value > 8.5) guidance.push("consider organic matter/sulfur: strongly alkaline soil blocks iron and phosphorus");
  }
  if (input.ecMsPerCm !== undefined) {
    const ec = nonNegative(input.ecMsPerCm, "ecMsPerCm");
    const value = Number(ec.toString());
    out.salinity = value < 0.5 ? "low-fertility" : value <= 2 ? "good" : value <= 4 ? "high-watch-sensitive-crops" : "saline-risk";
    if (value > 4) guidance.push("salt risk: flush with clean water and check fertilizer amounts");
  }
  const npk = {};
  for (const [field, label] of [["nitrogenMgKg", "nitrogen"], ["phosphorusMgKg", "phosphorus"], ["potassiumMgKg", "potassium"]]) {
    if (input[field] !== undefined) {
      const value = Number(nonNegative(input[field], field).toString());
      npk[label] = value < 20 ? "low" : value <= 60 ? "adequate" : "high";
      if (npk[label] === "low") guidance.push(label + " is low: consider targeted fertilizer");
    }
  }
  if (Object.keys(npk).length > 0) out.npk = Object.freeze(npk);
  if (input.soilTemperatureC !== undefined) {
    out.soilTemperatureC = num(input.soilTemperatureC, "soilTemperatureC").toString();
  }
  if (Object.keys(out).length === 0) fail("INVALID_SCIENCE_INPUT", "Provide at least one soil measurement.");
  return result({ ...out, guidance: Object.freeze(guidance) });
}

// ---- Sensor signal processing -------------------------------------------------

/** Moving average smoothing for noisy sensor streams. */
export function movingAverage(input = {}) {
  inputObject(input, ["values", "window"], "moving average input");
  assertDenseDataArray(input.values, { invalidCode: "INVALID_SCIENCE_INPUT", label: "values", maxLength: 100000 });
  const window = input.window ?? 5;
  if (!Number.isInteger(window) || window < 1) fail("INVALID_SCIENCE_INPUT", "window must be a positive integer.");
  const values = input.values.map((value, index) => num(value, "values[" + index + "]"));
  const smoothed = values.map((_, index) => {
    const start = Math.max(0, index - window + 1);
    const slice = values.slice(start, index + 1);
    const sum = slice.reduce((total, value) => total.add(value), Decimal.from("0"));
    return round(sum.divide(String(slice.length), 12).value, 4);
  });
  return result({ window, smoothed: Object.freeze(smoothed) });
}

/** 1D Kalman filter step: fuse a prediction with a noisy measurement. */
export function kalmanStep(input = {}) {
  inputObject(input, ["estimate", "estimateVariance", "measurement", "measurementVariance", "processVariance"], "kalman input");
  const estimate = num(input.estimate, "estimate");
  const estimateVariance = positive(input.estimateVariance, "estimateVariance");
  const measurement = num(input.measurement, "measurement");
  const measurementVariance = positive(input.measurementVariance, "measurementVariance");
  const processVariance = nonNegative(input.processVariance ?? 0, "processVariance");
  const predictedVariance = estimateVariance.add(processVariance);
  const gain = predictedVariance.divide(predictedVariance.add(measurementVariance), 12).value;
  const updated = estimate.add(gain.multiply(measurement.subtract(estimate)));
  const updatedVariance = Decimal.from("1").subtract(gain).multiply(predictedVariance);
  return result({
    estimate: round(updated, 6),
    estimateVariance: round(updatedVariance, 6),
    kalmanGain: round(gain, 6),
  });
}

// ---- Obstacle avoidance (ရှောင်ကွင်းသွားလာခြင်း) ----------------------------------

/**
 * Decide a robot's next move from distance readings. Safety first:
 * anything inside stopping distance stops the robot; otherwise steer
 * toward the clearest side. Deterministic and explainable.
 */
export function obstacleAvoidance(input = {}) {
  inputObject(input, ["frontMeters", "leftMeters", "rightMeters", "speedMps", "decelerationMps2", "reactionTimeSeconds"], "avoidance input");
  const front = nonNegative(input.frontMeters, "frontMeters");
  const left = nonNegative(input.leftMeters, "leftMeters");
  const right = nonNegative(input.rightMeters, "rightMeters");
  const stopping = stoppingDistance({
    speedMps: input.speedMps ?? "0.5",
    decelerationMps2: input.decelerationMps2 ?? "1",
    reactionTimeSeconds: input.reactionTimeSeconds ?? "0.2",
  });
  const stopAt = Decimal.from(stopping.totalStoppingDistanceMeters);
  const clearThreshold = stopAt.add(Decimal.from("0.3")); // safety margin
  if (front.compare(stopAt) <= 0) {
    return result({ action: "stop", reason: "obstacle inside stopping distance", stoppingDistanceMeters: stopping.totalStoppingDistanceMeters });
  }
  if (front.compare(clearThreshold) > 0) {
    return result({ action: "forward", reason: "path clear beyond stopping distance plus margin", stoppingDistanceMeters: stopping.totalStoppingDistanceMeters });
  }
  if (left.compare(right) > 0 && left.compare(clearThreshold) > 0) {
    return result({ action: "turn-left", reason: "front closing, left is clearest", stoppingDistanceMeters: stopping.totalStoppingDistanceMeters });
  }
  if (right.compare(clearThreshold) > 0) {
    return result({ action: "turn-right", reason: "front closing, right is clearest", stoppingDistanceMeters: stopping.totalStoppingDistanceMeters });
  }
  return result({ action: "stop-and-scan", reason: "no clear side; stop and rescan before moving", stoppingDistanceMeters: stopping.totalStoppingDistanceMeters });
}

// ---- Camera commerce / education helpers ---------------------------------------

/**
 * Weigh/measure from camera + scale fusion for shop use: unit price from
 * weight, with the scale reading treated as truth and camera label as
 * identification only. Money math stays exact.
 */
export function weighedPrice(input = {}) {
  inputObject(input, ["weightKg", "pricePerKg", "currencyScale"], "weighed price input");
  const weight = nonNegative(input.weightKg, "weightKg");
  const pricePerKg = nonNegative(input.pricePerKg, "pricePerKg");
  const scale = input.currencyScale ?? 0;
  const total = roundDecimal(weight.multiply(pricePerKg), scale, "half-away-from-zero");
  return result({
    weightKg: weight.toString(),
    pricePerKg: pricePerKg.toString(),
    totalPrice: total.toString(),
  });
}

// ---- Sensor catalog by platform -------------------------------------------------

export const SENSOR_CATALOG = Object.freeze([
  { sense: "vision", sensor: "phone camera / ESP32-CAM / Raspberry Pi Camera", measures: "image, object size, text (OCR later)", platforms: ["phone", "esp32", "raspberry-pi"] },
  { sense: "distance", sensor: "HC-SR04 ultrasonic", measures: "2cm-4m distance", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "distance", sensor: "VL53L0X ToF laser", measures: "precise short distance", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "light", sensor: "BH1750 lux", measures: "illuminance", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "sound", sensor: "INMP441 / MAX9814 microphone", measures: "sound level, voice input", platforms: ["esp32", "arduino", "raspberry-pi", "phone"] },
  { sense: "smell-gas", sensor: "MQ-2/MQ-135 gas", measures: "smoke, LPG, air quality ppm (calibration needed)", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "touch-pressure", sensor: "HX711 + load cell", measures: "weight/force for scales", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "touch-pressure", sensor: "FSR force sensor", measures: "touch pressure", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "motion", sensor: "MPU6050 IMU", measures: "acceleration, rotation, tilt", platforms: ["esp32", "arduino", "raspberry-pi", "phone"] },
  { sense: "environment", sensor: "BME280 / DHT22", measures: "temperature, humidity, pressure", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "soil", sensor: "capacitive soil moisture", measures: "soil moisture percent", platforms: ["esp32", "arduino", "raspberry-pi"] },
  { sense: "soil", sensor: "soil pH + EC + NPK probe (RS485)", measures: "pH, salinity, NPK", platforms: ["esp32", "raspberry-pi"] },
  { sense: "position", sensor: "NEO-6M GPS", measures: "location, speed", platforms: ["esp32", "arduino", "raspberry-pi", "phone"] },
]);

export function sensorsForPlatform(platform) {
  return SENSOR_CATALOG.filter((entry) => entry.platforms.includes(platform));
}
