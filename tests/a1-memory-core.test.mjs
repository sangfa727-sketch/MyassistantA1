import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeA1Memory, loadMemory, saveMemory, clearMemory, memorySummary,
  A1_MEMORY_LIMITS
} from "../lib/a1-memory-core.mjs";

function storage(initial = null) {
  let value = initial;
  return {
    getItem(key) { assert.equal(key, "a1-memory"); return value; },
    setItem(key, next) { assert.equal(key, "a1-memory"); value = next; },
    removeItem(key) { assert.equal(key, "a1-memory"); value = null; },
    read() { return value; }
  };
}

test("normalizes legacy preference records and drops unknown or malformed fields", () => {
  assert.deepEqual(normalizeA1Memory({
    userName: " Sai ", responseStyle: "detailed", preferredLanguage: "my-MM",
    notes: [" note ", "", 4], admin: true
  }), { userName: "Sai", responseStyle: "detailed", preferredLanguage: "my-MM", notes: ["note"] });
});

test("reads both legacy preference records and the versioned envelope", () => {
  assert.deepEqual(loadMemory(storage(JSON.stringify({ userName: "Sai", responseStyle: "concise" }))),
    { userName: "Sai", responseStyle: "concise" });
  assert.deepEqual(loadMemory(storage(JSON.stringify({ schemaVersion: 1, preferences: { userName: "Sai" } }))),
    { userName: "Sai" });
});

test("handles malformed, oversized and unavailable storage without throwing", () => {
  assert.deepEqual(loadMemory(storage("{")), {});
  assert.deepEqual(loadMemory(storage("x".repeat(A1_MEMORY_LIMITS.maxSerializedLength + 1))), {});
  assert.deepEqual(loadMemory({ getItem() { throw new Error("blocked"); } }), {});
  assert.equal(saveMemory({}, { setItem() { throw new Error("quota"); } }), false);
  assert.equal(clearMemory({ removeItem() { throw new Error("blocked"); } }), false);
});

test("writes a versioned, allowlisted, bounded envelope", () => {
  const target = storage();
  assert.equal(saveMemory({
    userName: "Ko Sai", responseStyle: "detailed",
    notes: ["A", "A", "B"], injected: "must not persist"
  }, target), true);
  assert.deepEqual(JSON.parse(target.read()), {
    schemaVersion: 1,
    preferences: { userName: "Ko Sai", responseStyle: "detailed", notes: ["A", "B"] }
  });
});

test("bounds notes, names, language and control characters", () => {
  const result = normalizeA1Memory({
    userName: "x".repeat(81),
    preferredLanguage: "en\\u0000US",
    notes: Array.from({ length: 60 }, (_, index) => `note-${index}`)
  });
  assert.deepEqual(result.notes, Array.from({ length: 50 }, (_, index) => `note-${index}`));
  assert.equal(result.userName, undefined);
  assert.equal(result.preferredLanguage, undefined);
});

test("clears preferences and summarizes only normalized values", () => {
  const target = storage(JSON.stringify({ userName: "Sai" }));
  assert.equal(clearMemory(target), true);
  assert.deepEqual(loadMemory(target), {});
  assert.equal(memorySummary({ userName: "Sai", notes: ["ok"], hidden: "no" }),
    "User name: Sai\\nUser notes: ok");
});
