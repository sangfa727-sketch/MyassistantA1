import test from "node:test";
import assert from "node:assert/strict";
import {
  signalFeatures, frequencySpectrum, detectImpacts, estimatePeriod,
} from "../lib/math-foundation/signal-processing.mjs";

const sine = (hz, rate, seconds, amplitude = 1) =>
  Array.from({ length: Math.floor(rate * seconds) }, (_, i) =>
    amplitude * Math.sin((2 * Math.PI * hz * i) / rate));

test("pure 440Hz tone: spectrum finds it exactly", () => {
  const spectrum = frequencySpectrum({ samples: sine(440, 8000, 0.1), sampleRateHz: 8000 });
  assert.ok(Math.abs(Number(spectrum.dominantFrequencyHz) - 440) <= 10);
  assert.ok(Number(spectrum.topFrequencies[0].sharePercent) > 40);
});

test("signal features: RMS of unit sine is about 0.707", () => {
  const features = signalFeatures({ samples: sine(100, 1000, 1), sampleRateHz: 1000 });
  assert.ok(Math.abs(Number(features.rms) - Math.SQRT1_2) < 0.01);
  assert.ok(Math.abs(Number(features.zeroCrossingRatePerSecond) - 200) < 5);
});

test("impact detection counts dice-like hits", () => {
  const samples = new Array(1000).fill(0);
  samples[100] = 0.9; samples[300] = 0.8; samples[650] = 1.0;
  const result = detectImpacts({ samples, sampleRateHz: 1000 });
  assert.equal(result.impactCount, 3);
  assert.equal(result.impacts[0].timeSeconds, "0.1");
});

test("period estimation finds heartbeat-like rhythm", () => {
  // 1.2 Hz pulse train = 72 cycles per minute.
  const result = estimatePeriod({
    samples: sine(1.2, 100, 10),
    sampleRateHz: 100,
    minPeriodSeconds: 0.3,
    maxPeriodSeconds: 2,
  });
  assert.ok(Math.abs(Number(result.cyclesPerMinute) - 72) < 3);
  assert.ok(Number(result.confidence) > 0.5);
});
