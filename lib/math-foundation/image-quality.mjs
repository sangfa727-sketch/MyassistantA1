import { Decimal, MathFoundationError } from "./decimal.mjs";
import { roundDecimal } from "./rounding.mjs";
import { assertPlainDataObject, assertDenseDataArray } from "./input-validation.mjs";

// Image quality assessment — measuring whether a photo is actually usable
// before A1 reads numbers from it.
//
// Honesty principle (agreed 2026-12-29): a blurred photo has lost
// information. Enhancement may make existing detail more visible, but
// AI-invented detail is a guess, never evidence. So this module measures
// blur, exposure, contrast and noise from real pixels and decides:
// usable, usable-with-caution, or retake. It never invents detail.

const fail = (code, message) => { throw new MathFoundationError(code, message); };
function round(value, scale = 2) {
  return roundDecimal(Decimal.from(Number(value).toFixed(12)), scale, "half-away-from-zero").toString();
}
function result(fields) {
  return Object.freeze({ ok: true, engine: "decimal-bigint-v1", version: "1.0.0", ...fields });
}

/**
 * Assess a grayscale image (rows of 0-255 pixel values, as produced by a
 * camera driver/decoder later). Computes:
 * - blurScore: variance of the Laplacian (low = blurred)
 * - brightness: mean pixel value; dark/bright clipping percentages
 * - contrast: standard deviation of pixel values
 * - noiseEstimate: mean absolute difference between neighbours in flat areas
 * Verdict is tuned for document/accounting reading by default.
 */
export function assessImageQuality(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_IMAGE_INPUT", unexpectedCode: "UNEXPECTED_IMAGE_FIELD",
    allowedFields: ["pixels", "purpose"],
    label: "image quality input",
  });
  const { pixels, purpose = "document" } = input;
  if (!["document", "scene", "product"].includes(purpose)) {
    fail("INVALID_IMAGE_INPUT", "purpose must be document, scene or product.");
  }
  assertDenseDataArray(pixels, { invalidCode: "INVALID_IMAGE_INPUT", label: "pixels", maxLength: 10000 });
  if (pixels.length < 3) fail("INVALID_IMAGE_INPUT", "image needs at least 3 rows to assess blur.");
  const height = pixels.length;
  let width = null;
  const grid = pixels.map((row, y) => {
    assertDenseDataArray(row, { invalidCode: "INVALID_IMAGE_INPUT", label: "pixels[" + y + "]", maxLength: 10000 });
    if (width === null) width = row.length;
    if (row.length !== width || width < 3) fail("INVALID_IMAGE_INPUT", "all rows must have the same width of at least 3.");
    return row.map((value, x) => {
      const pixel = Number(value);
      if (!Number.isFinite(pixel) || pixel < 0 || pixel > 255) {
        fail("INVALID_IMAGE_INPUT", "pixel values must be numbers from 0 to 255.");
      }
      return pixel;
    });
  });

  let sum = 0;
  let darkClipped = 0;
  let brightClipped = 0;
  for (const row of grid) {
    for (const pixel of row) {
      sum += pixel;
      if (pixel <= 5) darkClipped += 1;
      if (pixel >= 250) brightClipped += 1;
    }
  }
  const count = width * height;
  const mean = sum / count;
  let varianceSum = 0;
  for (const row of grid) for (const pixel of row) varianceSum += (pixel - mean) ** 2;
  const contrast = Math.sqrt(varianceSum / count);

  // Laplacian variance: sharp images have strong edge responses.
  const laplacians = [];
  const neighbourDiffs = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const laplacian =
        grid[y - 1][x] + grid[y + 1][x] + grid[y][x - 1] + grid[y][x + 1] - 4 * grid[y][x];
      laplacians.push(laplacian);
      neighbourDiffs.push(Math.abs(grid[y][x] - grid[y][x - 1]));
    }
  }
  const lapMean = laplacians.reduce((total, value) => total + value, 0) / laplacians.length;
  const blurScore = laplacians.reduce((total, value) => total + (value - lapMean) ** 2, 0) / laplacians.length;
  // Median neighbour difference: real edges are a minority of pixels, so
  // the median reflects flat-area noise instead of genuine detail.
  neighbourDiffs.sort((a, b) => a - b);
  const noiseEstimate = neighbourDiffs.length === 0
    ? 0
    : neighbourDiffs[Math.floor(neighbourDiffs.length / 2)];

  const darkPercent = (darkClipped / count) * 100;
  const brightPercent = (brightClipped / count) * 100;

  const problems = [];
  const blurThreshold = purpose === "document" ? 100 : 50;
  if (blurScore < blurThreshold) problems.push("blurred");
  if (mean < 60) problems.push("too-dark");
  if (mean > 210) problems.push("too-bright");
  if (darkPercent > 25) problems.push("shadow-detail-lost");
  if (brightPercent > 25) problems.push("highlight-detail-lost");
  if (contrast < 20) problems.push("low-contrast");
  if (noiseEstimate > 25) problems.push("noisy");

  const verdict =
    problems.length === 0 ? "usable" :
    problems.includes("blurred") || problems.length >= 3 ? "retake" :
    "usable-with-caution";

  const guidance = [];
  if (problems.includes("blurred")) guidance.push("hold steady, tap to focus, move closer instead of zooming, then retake");
  if (problems.includes("too-dark") || problems.includes("shadow-detail-lost")) guidance.push("add light or move to brighter area; avoid shadows over the subject");
  if (problems.includes("too-bright") || problems.includes("highlight-detail-lost")) guidance.push("reduce glare: change angle, avoid direct sun/flash reflection");
  if (problems.includes("low-contrast")) guidance.push("place the document on a contrasting background");
  if (problems.includes("noisy")) guidance.push("more light lets the camera use lower sensitivity and less noise");

  return result({
    purpose,
    width,
    height,
    blurScore: round(blurScore, 2),
    brightness: round(mean, 2),
    contrast: round(contrast, 2),
    noiseEstimate: round(noiseEstimate, 2),
    darkClippedPercent: round(darkPercent, 2),
    brightClippedPercent: round(brightPercent, 2),
    problems: Object.freeze(problems),
    verdict,
    guidance: Object.freeze(guidance),
    honesty: "measurement only: no detail invented; a blurred photo is reported blurred, not reconstructed as fact",
  });
}

/**
 * Enhancement record: any sharpening/contrast/AI enhancement applied to an
 * image must be recorded, the original kept, and AI-invented detail
 * labelled as guess — never usable as accounting/legal evidence.
 */
export function recordEnhancement(input = {}) {
  assertPlainDataObject(input, {
    invalidCode: "INVALID_IMAGE_INPUT", unexpectedCode: "UNEXPECTED_IMAGE_FIELD",
    allowedFields: ["method", "originalKept"],
    label: "enhancement record input",
  });
  const { method, originalKept } = input;
  const methods = {
    "contrast": { inventsDetail: false, evidenceUsable: true },
    "sharpen": { inventsDetail: false, evidenceUsable: true },
    "denoise": { inventsDetail: false, evidenceUsable: true },
    "ai-deblur": { inventsDetail: true, evidenceUsable: false },
    "ai-super-resolution": { inventsDetail: true, evidenceUsable: false },
  };
  if (!methods[method]) fail("INVALID_IMAGE_INPUT", "method must be contrast, sharpen, denoise, ai-deblur or ai-super-resolution.");
  if (originalKept !== true) {
    fail("ORIGINAL_NOT_KEPT", "The original image must be kept before any enhancement; enhancement never replaces evidence.");
  }
  return result({
    method,
    originalKept: true,
    inventsDetail: methods[method].inventsDetail,
    evidenceUsable: methods[method].evidenceUsable,
    label: methods[method].inventsDetail
      ? "AI-estimated detail: guess, not evidence"
      : "existing detail made more visible",
  });
}
