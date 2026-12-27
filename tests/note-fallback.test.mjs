import test from "node:test";
import assert from "node:assert/strict";
import { readNoteFallback, writeNoteFallback } from "../lib/note-fallback.mjs";

const KEY = "a1-notes-fallback-v1";
function memoryStorage(initial = null) {
  let value = initial;
  return { getItem() { return value; }, setItem(_key, next) { value = next; }, raw() { return value; } };
}

test("missing fallback initializes empty collections and valid data round-trips", () => {
  const storage = memoryStorage();
  assert.deepEqual(readNoteFallback(storage, KEY), { notes: [], categories: [] });
  const data = { notes: [{ id: "n1" }], categories: [{ id: "c1" }] };
  writeNoteFallback(storage, KEY, data);
  assert.deepEqual(readNoteFallback(storage, KEY), data);
});

test("corrupt and malformed data is rejected without changing stored bytes", () => {
  for (const raw of ["{broken", "null", "[]", JSON.stringify({ notes: [] }), JSON.stringify({ notes: {}, categories: [] })]) {
    const storage = memoryStorage(raw);
    assert.throws(() => readNoteFallback(storage, KEY));
    assert.equal(storage.raw(), raw);
  }
});

test("read permission failures are surfaced", () => {
  let writes = 0;
  const storage = { getItem() { throw new Error("denied"); }, setItem() { writes++; } };
  assert.throws(() => readNoteFallback(storage, KEY), /cannot be read/i);
  assert.equal(writes, 0);
});

test("quota and write permission failures are surfaced", () => {
  const storage = { getItem: () => null, setItem() { throw new Error("quota"); } };
  assert.throws(() => writeNoteFallback(storage, KEY, { notes: [], categories: [] }), /could not save/i);
});

test("missing, null, and non-array collection fields are rejected", () => {
  for (const value of [{ notes: [], categories: null }, { notes: "bad", categories: [] }, { notes: [], categories: {} }]) {
    assert.throws(() => readNoteFallback({ getItem: () => JSON.stringify(value) }, KEY), /incomplete/i);
  }
});
