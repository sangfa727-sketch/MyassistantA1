import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

// Signal processing foundation — extracting information hidden in signals:
// sound, vibration, WiFi CSI, sensor streams.
//
// Lip reading, dice-from-sound, through-wall WiFi sensing all share one
// root: the signal carries information, mathematics extracts it as
// features (frequencies, impacts, rhythms), and a model matches patterns.
// This module computes those features exactly. Inference from them stays
// probabilistic and follows the vision-inference honesty contract.

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function round(value, scale = 4) {
  return roundDecimal(Decimal.from(Number(value).toFixed(12)), scale, "half-away-from-zero").toString();
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}

function readSignal(input, label) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_SIGNAL_INPUT", unexpectedCode: "UNEXPECTED_SIGNAL_FIELD",
    allowedFields: ["samples", "sampleRateHz"],
    label,
  });
  assertDenseDataArray(input.samples, { invalidCode: "INVALID_SIGNAL_INPUT", label: "samples", maxLength: 1000000 });
  if (input.samples.length < 4) fail("INVALID_SIGNAL_INPUT", "signal needs at least 4 samples.");
  const sampleRateHz = Number(input.sampleRateHz);
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    fail("INVALID_SIGNAL_INPUT", "sampleRateHz must be a positive number.");
  }
  const samples = input.samples.map((value, index) => {
    const sample = Number(value);
    if (!Number.isFinite(sample)) fail("INVALID_SIGNAL_INPUT", "samples[" + index + "] must be finite.");
    return sample;
  });
  return { samples, sampleRateHz };
}

/**
 * Basic time-domain features: RMS energy, peak, zero-crossing rate
 * (rough pitch/noisiness indicator), crest factor.
 */
export function signalFeatures(input = {}) {
  const { samples, sampleRateHz } = readSignal(input, "signal features input");
  const mean = samples.reduce((total, value) => total + value, 0) / samples.length;
  const centered = samples.map((value) => value - mean);
  const rms = Math.sqrt(centered.reduce((total, value) => total + value ** 2, 0) / samples.length);
  const peak = Math.max(...centered.map(Math.abs));
  let crossings = 0;
  for (let i = 1; i < centered.length; i += 1) {
    if ((centered[i - 1] < 0 && centered[i] >= 0) || (centered[i - 1] >= 0 && centered[i] < 0)) crossings += 1;
  }
  const duration = samples.length / sampleRateHz;
  return result({
    sampleCount: samples.length,
    durationSeconds: round(duration, 6),
    mean: round(mean, 6),
    rms: round(rms, 6),
    peak: round(peak, 6),
    crestFactor: rms > 0 ? round(peak / rms, 4) : "0",
    zeroCrossingRatePerSecond: round(crossings / duration, 4),
  });
}

/**
 * Frequency spectrum via DFT magnitude (exact, O(n^2) — foundation scale;
 * a production FFT produces identical values faster). Returns dominant
 * frequency, spectral centroid and the strongest frequency bins.
 */
export function frequencySpectrum(input = {}) {
  const { samples, sampleRateHz } = readSignal(input, "spectrum input");
  const n = samples.length;
  if (n > 8192) fail("INVALID_SIGNAL_INPUT", "foundation DFT is capped at 8192 samples; window the signal first.");
  const mean = samples.reduce((total, value) => total + value, 0) / n;
  const bins = [];
  for (let k = 0; k <= Math.floor(n / 2); k += 1) {
    let real = 0;
    let imaginary = 0;
    for (let t = 0; t < n; t += 1) {
      const angle = (-2 * Math.PI * k * t) / n;
      const value = samples[t] - mean;
      real += value * Math.cos(angle);
      imaginary += value * Math.sin(angle);
    }
    bins.push({
      frequencyHz: round((k * sampleRateHz) / n, 4),
      magnitude: Math.hypot(real, imaginary) / n,
    });
  }
  const totalMagnitude = bins.reduce((total, bin) => total + bin.magnitude, 0);
  const centroid = totalMagnitude > 0
    ? bins.reduce((total, bin) => total + Number(bin.frequencyHz) * bin.magnitude, 0) / totalMagnitude
    : 0;
  const ranked = [...bins]
    .filter((bin) => Number(bin.frequencyHz) > 0)
    .sort((a, b) => b.magnitude - a.magnitude)
    .slice(0, 5)
    .map((bin) => Object.freeze({
      frequencyHz: bin.frequencyHz,
      magnitude: round(bin.magnitude, 6),
      sharePercent: totalMagnitude > 0 ? round((bin.magnitude / totalMagnitude) * 100, 2) : "0",
    }));
  return result({
    sampleCount: n,
    frequencyResolutionHz: round(sampleRateHz / n, 4),
    dominantFrequencyHz: ranked.length > 0 ? ranked[0].frequencyHz : "0",
    spectralCentroidHz: round(centroid, 4),
    topFrequencies: Object.freeze(ranked),
  });
}

/**
 * Impact/event detection: count distinct bursts above a threshold
 * (dice hits in a cup, knocks, footsteps) with their times and strengths.
 */
export function detectImpacts(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_SIGNAL_INPUT", unexpectedCode: "UNEXPECTED_SIGNAL_FIELD",
    allowedFields: ["samples", "sampleRateHz", "thresholdRatio", "minGapSeconds"],
    label: "impact detection input",
  });
  const { samples, sampleRateHz } = readSignal(
    { samples: input.samples, sampleRateHz: input.sampleRateHz },
    "impact detection input",
  );
  const thresholdRatio = input.thresholdRatio === undefined ? 0.5 : Number(input.thresholdRatio);
  const minGapSeconds = input.minGapSeconds === undefined ? 0.05 : Number(input.minGapSeconds);
  if (!(thresholdRatio > 0 && thresholdRatio <= 1)) fail("INVALID_SIGNAL_INPUT", "thresholdRatio must be in (0, 1].");
  if (!(minGapSeconds >= 0)) fail("INVALID_SIGNAL_INPUT", "minGapSeconds must not be negative.");
  const peak = Math.max(...samples.map(Math.abs));
  if (peak === 0) return result({ impactCount: 0, impacts: Object.freeze([]), peak: "0" });
  const threshold = peak * thresholdRatio;
  const minGapSamples = Math.floor(minGapSeconds * sampleRateHz);
  const impacts = [];
  let lastImpactIndex = -Infinity;
  for (let i = 0; i < samples.length; i += 1) {
    if (Math.abs(samples[i]) >= threshold && i - lastImpactIndex > minGapSamples) {
      // Strength = peak absolute value in the burst window.
      let strength = Math.abs(samples[i]);
      for (let j = i; j < Math.min(samples.length, i + Math.max(1, minGapSamples)); j += 1) {
        strength = Math.max(strength, Math.abs(samples[j]));
      }
      impacts.push(Object.freeze({
        timeSeconds: round(i / sampleRateHz, 6),
        strength: round(strength, 6),
      }));
      lastImpactIndex = i;
    }
  }
  return result({
    impactCount: impacts.length,
    impacts: Object.freeze(impacts),
    peak: round(peak, 6),
    threshold: round(threshold, 6),
  });
}

/**
 * Rhythm/period estimation by autocorrelation: heartbeat, footsteps,
 * machine cycles, speech pitch period. Returns the strongest period.
 */
export function estimatePeriod(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_SIGNAL_INPUT", unexpectedCode: "UNEXPECTED_SIGNAL_FIELD",
    allowedFields: ["samples", "sampleRateHz", "minPeriodSeconds", "maxPeriodSeconds"],
    label: "period estimation input",
  });
  const { samples, sampleRateHz } = readSignal(
    { samples: input.samples, sampleRateHz: input.sampleRateHz },
    "period estimation input",
  );
  const minLag = Math.max(1, Math.floor((input.minPeriodSeconds ?? 0.01) * sampleRateHz));
  const maxLag = Math.min(
    samples.length - 1,
    Math.ceil((input.maxPeriodSeconds ?? samples.length / sampleRateHz / 2) * sampleRateHz),
  );
  if (maxLag <= minLag) fail("INVALID_SIGNAL_INPUT", "period search range is empty for this signal.");
  const mean = samples.reduce((total, value) => total + value, 0) / samples.length;
  const centered = samples.map((value) => value - mean);
  const energy = centered.reduce((total, value) => total + value ** 2, 0);
  if (energy === 0) fail("INVALID_SIGNAL_INPUT", "flat signal has no period.");
  let bestLag = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let score = 0;
    for (let i = 0; i + lag < centered.length; i += 1) score += centered[i] * centered[i + lag];
    score /= energy;
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }
  const periodSeconds = bestLag / sampleRateHz;
  return result({
    periodSeconds: round(periodSeconds, 6),
    frequencyHz: round(1 / periodSeconds, 4),
    cyclesPerMinute: round(60 / periodSeconds, 2),
    confidence: round(Math.max(0, Math.min(1, bestScore)), 4),
  });
}
