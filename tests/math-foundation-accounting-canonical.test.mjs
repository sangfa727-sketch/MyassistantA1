import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeAccountingJson,
  hashCanonicalAccountingValue,
  hashAccountingJournalEvent,
  digestAccountingCommand
} from "../lib/math-foundation/accounting-canonical.mjs";

test("canonicalizes objects independent of insertion order", () => {
  assert.equal(canonicalizeAccountingJson({ z: 1, a: { y: true, x: null } }),
    '{"a":{"x":null,"y":true},"z":1}');
  assert.equal(
    hashCanonicalAccountingValue({ z: 1, a: 2 }),
    hashCanonicalAccountingValue({ a: 2, z: 1 })
  );
});

test("preserves array order and normalizes negative zero", () => {
  assert.equal(canonicalizeAccountingJson([1, -0, "x"]), '[1,0,"x"]');
  assert.notEqual(hashCanonicalAccountingValue([1, 2]), hashCanonicalAccountingValue([2, 1]));
});

test("accepts null-prototype records", () => {
  const value = Object.create(null);
  value.account = "1000";
  value.amount = "12.34";
  assert.equal(canonicalizeAccountingJson(value), '{"account":"1000","amount":"12.34"}');
});

test("rejects undefined, bigint, functions, symbols and non-finite numbers", () => {
  for (const value of [undefined, 1n, () => {}, Symbol("x"), NaN, Infinity, -Infinity]) {
    assert.throws(() => canonicalizeAccountingJson(value), /Invalid accounting canonical value/);
  }
  assert.throws(() => canonicalizeAccountingJson({ value: undefined }), /JSON-compatible/);
});

test("rejects sparse arrays and extra array properties", () => {
  const sparse = [];
  sparse.length = 1;
  assert.throws(() => canonicalizeAccountingJson(sparse), /sparse arrays/);
  const extra = [1];
  extra.note = "not allowed";
  assert.throws(() => canonicalizeAccountingJson(extra), /extra or symbol/);
});

test("rejects accessors, non-enumerable properties and symbol keys without invoking getters", () => {
  let invoked = false;
  const accessor = {};
  Object.defineProperty(accessor, "secret", { enumerable: true, get() { invoked = true; return "x"; } });
  assert.throws(() => canonicalizeAccountingJson(accessor), /data properties/);
  assert.equal(invoked, false);

  const hidden = {};
  Object.defineProperty(hidden, "hidden", { value: 1, enumerable: false });
  assert.throws(() => canonicalizeAccountingJson(hidden), /data properties/);

  const symbolKey = { [Symbol("hidden")]: 1 };
  assert.throws(() => canonicalizeAccountingJson(symbolKey), /symbol keys/);
});

test("rejects cycles and exotic object prototypes", () => {
  const circular = {};
  circular.self = circular;
  assert.throws(() => canonicalizeAccountingJson(circular), /circular reference/);
  assert.throws(() => canonicalizeAccountingJson(new Date()), /plain or null prototype/);
});

test("enforces depth and node limits", () => {
  let deep = {};
  let cursor = deep;
  for (let i = 0; i < 66; i += 1) {
    cursor.next = {};
    cursor = cursor.next;
  }
  assert.throws(() => canonicalizeAccountingJson(deep), /maximum nesting depth/);
});

test("event hashes are domain-separated and linked to previous hash", () => {
  const event = { eventId: "evt-1", sequence: 1, type: "journal-created" };
  const first = hashAccountingJournalEvent({ event });
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, hashAccountingJournalEvent({ event, previousHash: "a".repeat(64) }));
  assert.notEqual(first, hashCanonicalAccountingValue(event));
  assert.throws(() => hashAccountingJournalEvent({ event, previousHash: "bad" }), /previousHash/);
});

test("command digests are stable and domain-separated", () => {
  const command = { operation: "post", journalId: "j-1", bookId: "b-1" };
  assert.equal(digestAccountingCommand(command), digestAccountingCommand({ bookId: "b-1", journalId: "j-1", operation: "post" }));
  assert.notEqual(digestAccountingCommand(command), hashCanonicalAccountingValue(command));
});
