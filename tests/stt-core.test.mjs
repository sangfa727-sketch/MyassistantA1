import test from "node:test";
import assert from "node:assert/strict";
import {
  nextSttState, downloadPercent, wordsToText, createTranscript,
  applySttEvent, transcriptText, mergeTranscript, detectNumbers, deriveModelStatus, formatBytes, STT_ASSETS,
} from "../lib/stt-core.mjs";

test("state machine only allows real transitions", () => {
  assert.equal(nextSttState("idle", "downloading"), "downloading");
  assert.equal(nextSttState("downloading", "loading"), "loading");
  assert.equal(nextSttState("loading", "listening"), "listening");
  assert.equal(nextSttState("listening", "processing"), "processing");
  assert.equal(nextSttState("processing", "idle"), "idle");
  assert.equal(nextSttState("error", "downloading"), "downloading");
  // late/duplicate worker messages cannot resurrect a session
  assert.equal(nextSttState("idle", "processing"), "idle");
  assert.equal(nextSttState("downloading", "listening"), "downloading");
  assert.equal(nextSttState("bogus", "idle"), "bogus");
});

test("download percent clamps and reports unknown size", () => {
  assert.equal(downloadPercent(0, 100), 0);
  assert.equal(downloadPercent(50, 100), 50);
  assert.equal(downloadPercent(150, 100), 100);
  assert.equal(downloadPercent(50, 0), null);
});

test("words join without spaces where flagged", () => {
  assert.equal(wordsToText([{ text: "မင်္ဂလာ" }, { text: "ပါ", join: true }]), "မင်္ဂလာပါ");
  assert.equal(wordsToText([{ text: "hello" }, { text: "world" }]), "hello world");
  assert.equal(wordsToText([]), "");
  assert.equal(wordsToText(null), "");
});

test("transcript commits, replaces and shows partials", () => {
  let t = createTranscript();
  t = applySttEvent(t, { type: "partial", open: [{ text: "ဆန်" }], tail: [{ text: "ရောင်း" }] });
  assert.equal(transcriptText(t), "ဆန် ရောင်း");
  assert.equal(transcriptText(t, { partial: false }), "");
  t = applySttEvent(t, { type: "commit", words: [{ text: "ဆန်ရောင်း" }, { text: "တယ်", join: true }] });
  assert.equal(transcriptText(t), "ဆန်ရောင်းတယ်");
  t = applySttEvent(t, { type: "replace", words: [{ text: "ဆန်ဝယ်" }] });
  assert.equal(transcriptText(t, { partial: false }), "ဆန်ဝယ်");
  // original transcript objects are not mutated
  const before = createTranscript();
  applySttEvent(before, { type: "commit", words: [{ text: "x" }] });
  assert.equal(before.committed.length, 0);
});

test("merge keeps what the user already typed", () => {
  assert.equal(mergeTranscript("", "မင်္ဂလာပါ"), "မင်္ဂလာပါ");
  assert.equal(mergeTranscript("ဒီနေ့", "ဆန်ရောင်းတယ်"), "ဒီနေ့ ဆန်ရောင်းတယ်");
  assert.equal(mergeTranscript("ဒီနေ့ ", "ဆန်ရောင်းတယ်"), "ဒီနေ့ ဆန်ရောင်းတယ်");
  assert.equal(mergeTranscript("ဒီနေ့", "  "), "ဒီနေ့");
});

test("number detection catches digits and Burmese number words", () => {
  assert.equal(detectNumbers("ဆန် ၅၀၀၀၀ ကျပ်").hasNumbers, true);
  assert.equal(detectNumbers("ငါးသောင်း ရတယ်").hasNumbers, true);
  assert.equal(detectNumbers("total 50000").hasNumbers, true);
  assert.equal(detectNumbers("မင်္ဂလာပါ").hasNumbers, false);
  assert.equal(detectNumbers("").hasNumbers, false);
  assert.ok(detectNumbers("၅ သိန်း").matches.includes("သိန်း"));
});

test("model status derives ready / not-downloaded / incomplete", () => {
  const full = STT_ASSETS.map((a) => ({ id: a.id, bytes: a.expectedBytes }));
  const ready = deriveModelStatus(full);
  assert.equal(ready.status, "ready");
  assert.ok(ready.totalBytes > 35000000);
  assert.equal(deriveModelStatus([]).status, "not-downloaded");
  assert.equal(deriveModelStatus(STT_ASSETS.map((a) => ({ id: a.id, bytes: null }))).status, "not-downloaded");
  // model missing but engine present -> incomplete, named in missing
  const partial = deriveModelStatus([{ id: "engine", bytes: 881201 }]);
  assert.equal(partial.status, "incomplete");
  assert.ok(partial.missing.includes("model"));
  // truncated/corrupt model in cache -> incomplete, named in corrupt
  const corrupt = deriveModelStatus(full.map((a) => a.id === "model" ? { ...a, bytes: 12345 } : a));
  assert.equal(corrupt.status, "incomplete");
  assert.deepEqual(corrupt.corrupt, ["model"]);
  // optional paragraph asset missing still counts ready
  assert.equal(deriveModelStatus(full.filter((a) => a.id !== "para")).status, "ready");
});

test("byte formatting for the model manager", () => {
  assert.equal(formatBytes(35838550), "34.2 MB");
  assert.equal(formatBytes(881201), "861 KB");
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(null), "—");
  assert.equal(formatBytes(2 * 1024 * 1024 * 1024), "2.00 GB");
});
