import test from "node:test";
import assert from "node:assert/strict";
import { assessImageQuality, recordEnhancement } from "../lib/math-foundation/image-quality.mjs";

// Sharp checkerboard = strong edges; flat grey = fully blurred/blank.
const sharp = Array.from({ length: 20 }, (_, y) =>
  Array.from({ length: 20 }, (_, x) => ((Math.floor(x/4) + Math.floor(y/4)) % 2 === 0 ? 30 : 220)),
);
const flat = Array.from({ length: 20 }, () => Array.from({ length: 20 }, () => 128));
const dark = Array.from({ length: 20 }, (_, y) =>
  Array.from({ length: 20 }, (_, x) => ((Math.floor(x/4) + Math.floor(y/4)) % 2 === 0 ? 0 : 20)),
);

test("sharp image is usable, flat image is blurred and needs retake", () => {
  const good = assessImageQuality({ pixels: sharp });
  assert.equal(good.verdict, "usable");
  assert.ok(Number(good.blurScore) > 100);
  const blurred = assessImageQuality({ pixels: flat });
  assert.equal(blurred.verdict, "retake");
  assert.ok(blurred.problems.includes("blurred"));
  assert.ok(blurred.guidance.length > 0);
});

test("dark image is flagged with guidance", () => {
  const result = assessImageQuality({ pixels: dark });
  assert.ok(result.problems.includes("too-dark"));
  assert.ok(result.guidance.some((line) => line.includes("light")));
});

test("enhancement honesty: AI detail is labelled guess, original required", () => {
  const ai = recordEnhancement({ method: "ai-deblur", originalKept: true });
  assert.equal(ai.inventsDetail, true);
  assert.equal(ai.evidenceUsable, false);
  const contrast = recordEnhancement({ method: "contrast", originalKept: true });
  assert.equal(contrast.evidenceUsable, true);
  assert.throws(() => recordEnhancement({ method: "sharpen", originalKept: false }), /original image must be kept/);
});
