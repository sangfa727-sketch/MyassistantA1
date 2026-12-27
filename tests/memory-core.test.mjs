import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemoryDocument,
  validateMemoryDocument,
  parseMemoryDocument,
  upsertMemoryRecord,
  retrieveMemoryRecords,
  expireMemoryRecords,
  deleteMemoryRecord,
  consolidateMemoryRecords,
  exportMemoryDocument,
  MEMORY_SCHEMA_VERSION,
  MEMORY_LIMITS
} from "../lib/memory-core.mjs";

const createdAt = "2026-01-01T00:00:00.000Z";
const updatedAt = "2026-01-01T00:00:00.000Z";
const record = (overrides = {}) => ({
  id: "mem-1",
  type: "user_preference",
  value: "မြန်မာဘာသာဖြင့် ဖြေပါ",
  scope: { kind: "local", key: "browser-profile" },
  confidence: 1,
  source: "user_explicit",
  createdAt,
  updatedAt,
  expiresAt: null,
  version: 1,
  ...overrides
});

test("creates a versioned empty memory document", () => {
  assert.deepEqual(createMemoryDocument(), { schemaVersion: MEMORY_SCHEMA_VERSION, revision: 0, records: [] });
  assert.equal(MEMORY_LIMITS.maxRecords, 500);
});

test("accepts valid records and returns an isolated normalized copy", () => {
  const source = { schemaVersion: 1, revision: 1, records: [record()] };
  const result = validateMemoryDocument(source);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  result.value.records[0].scope.key = "changed";
  assert.equal(source.records[0].scope.key, "browser-profile");
});

test("rejects unsupported versions, unknown keys, invalid confidence, and duplicate IDs", () => {
  assert.equal(validateMemoryDocument({ ...createMemoryDocument(), schemaVersion: 2 }).ok, false);
  assert.equal(validateMemoryDocument({ ...createMemoryDocument(), unexpected: true }).ok, false);
  assert.equal(validateMemoryDocument({ schemaVersion: 1, revision: 0, records: [record({ confidence: 1.1 })] }).ok, false);
  assert.equal(validateMemoryDocument({ schemaVersion: 1, revision: 0, records: [record(), record()] }).ok, false);
});

test("rejects accessor properties without invoking their getters", () => {
  let invoked = false;
  const hostile = createMemoryDocument();
  Object.defineProperty(hostile, "revision", { enumerable: true, get() { invoked = true; return 0; } });
  assert.equal(validateMemoryDocument(hostile).ok, false);
  assert.equal(invoked, false);
});

test("rejects symbols, hidden properties, exotic prototypes, and array subclasses", () => {
  const symbolDoc = createMemoryDocument();
  symbolDoc[Symbol("hidden")] = true;
  assert.equal(validateMemoryDocument(symbolDoc).ok, false);

  const hiddenDoc = createMemoryDocument();
  Object.defineProperty(hiddenDoc, "hidden", { value: true });
  assert.equal(validateMemoryDocument(hiddenDoc).ok, false);

  const exotic = Object.assign(Object.create({ polluted: true }), createMemoryDocument());
  assert.equal(validateMemoryDocument(exotic).ok, false);

  class RecordList extends Array {}
  const subclassDoc = { schemaVersion: 1, revision: 0, records: new RecordList(record()) };
  assert.equal(validateMemoryDocument(subclassDoc).ok, false);
});

test("rejects sparse arrays, array accessors, and hidden array properties", () => {
  const sparse = [];
  sparse.length = 1;
  assert.equal(validateMemoryDocument({ schemaVersion: 1, revision: 0, records: sparse }).ok, false);

  let invoked = false;
  const accessor = [];
  Object.defineProperty(accessor, "0", { enumerable: true, get() { invoked = true; return record(); } });
  assert.equal(validateMemoryDocument({ schemaVersion: 1, revision: 0, records: accessor }).ok, false);
  assert.equal(invoked, false);

  const hidden = [record()];
  Object.defineProperty(hidden, "extra", { value: true });
  assert.equal(validateMemoryDocument({ schemaVersion: 1, revision: 0, records: hidden }).ok, false);
});

test("enforces record, scope, type, source, date, and version constraints", () => {
  const invalid = [
    record({ id: "" }),
    record({ type: "unknown" }),
    record({ value: " " }),
    record({ value: "x".repeat(2_001) }),
    record({ scope: { kind: "business", key: "" } }),
    record({ source: "unverified" }),
    record({ createdAt: "not-a-date" }),
    record({ updatedAt: "2025-12-31T23:59:59.000Z" }),
    record({ expiresAt: createdAt }),
    record({ version: 0 })
  ];
  for (const item of invalid) {
    assert.equal(validateMemoryDocument({ schemaVersion: 1, revision: 0, records: [item] }).ok, false);
  }
});

test("upserts records with monotonic revision and per-record versioning", () => {
  const first = upsertMemoryRecord(createMemoryDocument(), record());
  assert.equal(first.revision, 1);
  const updated = upsertMemoryRecord(first, record({ value: "Updated", updatedAt: "2026-01-02T00:00:00.000Z", version: 99 }));
  assert.equal(updated.revision, 2);
  assert.equal(updated.records[0].version, 2);
  assert.equal(updated.records[0].createdAt, createdAt);
  assert.equal(updated.records[0].value, "Updated");
});

test("rejects backwards updates and invalid record inputs", () => {
  const first = upsertMemoryRecord(createMemoryDocument(), record({ updatedAt: "2026-01-02T00:00:00.000Z" }));
  assert.throws(() => upsertMemoryRecord(first, record({ updatedAt: "2026-01-01T12:00:00.000Z" })), /backwards/);
  assert.throws(() => upsertMemoryRecord(first, { ...record(), confidence: NaN }), /validation/);
});

test("prevents changing a record's type, scope, or provenance through an update", () => {
  const doc = upsertMemoryRecord(createMemoryDocument(), record());
  assert.throws(() => upsertMemoryRecord(doc, record({ source: "assistant_inferred" })), /immutable/);
  assert.throws(() => upsertMemoryRecord(doc, record({ scope: { kind: "business", key: "shop-a" } })), /immutable/);
  assert.throws(() => upsertMemoryRecord(doc, record({ type: "business_knowledge" })), /immutable/);
});

test("retrieves only matching scope, type, confidence, and non-expired records", () => {
  const doc = upsertMemoryRecord(createMemoryDocument(), record({ expiresAt: "2026-01-03T00:00:00.000Z" }));
  const otherScope = record({ id: "mem-2", scope: { kind: "business", key: "shop-a" }, type: "business_knowledge", confidence: 0.5 });
  const withOther = upsertMemoryRecord(doc, otherScope);
  const found = retrieveMemoryRecords(withOther, {
    now: "2026-01-02T00:00:00.000Z",
    scope: { kind: "local", key: "browser-profile" },
    type: "user_preference",
    minConfidence: 0.9
  });
  assert.deepEqual(found.map((item) => item.id), ["mem-1"]);
  assert.equal(retrieveMemoryRecords(withOther, { now: "2026-01-04T00:00:00.000Z" }).length, 1);
  assert.throws(() => retrieveMemoryRecords(withOther, { minConfidence: 2 }), /confidence/);
  assert.throws(() => retrieveMemoryRecords(withOther, { type: "unknown" }), /type/);
});

test("expires records explicitly and increments revision only when records are removed", () => {
  const doc = upsertMemoryRecord(createMemoryDocument(), record({ expiresAt: "2026-01-02T00:00:00.000Z" }));
  const expired = expireMemoryRecords(doc, "2026-01-02T00:00:00.000Z");
  assert.deepEqual(expired.expiredIds, ["mem-1"]);
  assert.equal(expired.document.records.length, 0);
  assert.equal(expired.document.revision, 2);
  const unchanged = expireMemoryRecords(expired.document, "2026-01-03T00:00:00.000Z");
  assert.equal(unchanged.document.revision, 2);
});

test("deletes records idempotently", () => {
  const doc = upsertMemoryRecord(createMemoryDocument(), record());
  const deleted = deleteMemoryRecord(doc, "mem-1");
  assert.equal(deleted.records.length, 0);
  assert.equal(deleted.revision, 2);
  assert.deepEqual(deleteMemoryRecord(deleted, "missing"), deleted);
});

test("consolidates only exact normalized duplicates within the same scope and provenance", () => {
  let doc = upsertMemoryRecord(createMemoryDocument(), record({ value: " Tea ", confidence: 0.7 }));
  doc = upsertMemoryRecord(doc, record({ id: "mem-2", value: "tea", confidence: 0.9 }));
  doc = upsertMemoryRecord(doc, record({ id: "mem-3", value: "tea", source: "assistant_inferred", confidence: 1 }));
  doc = upsertMemoryRecord(doc, record({ id: "mem-4", value: "tea", scope: { kind: "business", key: "shop-a" } }));
  const result = consolidateMemoryRecords(doc);
  assert.equal(result.records.length, 3);
  assert.equal(result.records.find((item) => item.scope.kind === "local").id, "mem-2");
});

test("round-trips exported data and rejects malformed or oversized serialized input", () => {
  const doc = upsertMemoryRecord(createMemoryDocument(), record());
  const exported = exportMemoryDocument(doc);
  assert.deepEqual(parseMemoryDocument(exported), { ok: true, value: doc });
  assert.equal(parseMemoryDocument("{").ok, false);
  assert.equal(parseMemoryDocument("x".repeat(2_000_001)).ok, false);
});
