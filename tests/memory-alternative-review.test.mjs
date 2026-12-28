import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryDocument, upsertMemoryRecord } from "../lib/memory-core.mjs";
import { reviewMemoryAlternatives } from "../lib/memory-alternative-review.mjs";

const base = {
  type: "business_knowledge",
  scope: { kind: "business", key: "shop-a" },
  confidence: 0.9,
  source: "user_explicit",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  expiresAt: null,
  version: 1
};

function makeDocument(records) {
  return records.reduce((doc, item) => upsertMemoryRecord(doc, { ...base, ...item }), createMemoryDocument());
}

test("reports distinct candidate values without selecting a winner", () => {
  const doc = makeDocument([
    { id: "price-old", value: "Selling price: 1,500", confidence: 0.99 },
    { id: "price-new", value: "Selling price: 1,800", source: "user_confirmed", updatedAt: "2026-01-03T00:00:00.000Z" }
  ]);
  const result = reviewMemoryAlternatives(doc, ["price-old", "price-new"], {
    now: "2026-01-04T00:00:00.000Z",
    scope: { kind: "business", key: "shop-a" }
  });
  assert.equal(result.status, "multiple_alternatives");
  assert.equal(result.requiresHumanOrPolicyReview, true);
  assert.equal(result.selectedCandidateId, null);
  assert.equal(result.distinctValueCount, 2);
  assert.deepEqual(result.alternatives.map((item) => item.records[0].id), ["price-old", "price-new"]);
});

test("groups NFKC/case/whitespace-equivalent values but preserves original evidence", () => {
  const doc = makeDocument([
    { id: "one", value: "  ＴＥＡ  " },
    { id: "two", value: "tea", source: "user_confirmed" }
  ]);
  const result = reviewMemoryAlternatives(doc, ["one", "two"], { now: "2026-01-04T00:00:00.000Z" });
  assert.equal(result.status, "single_alternative");
  assert.equal(result.distinctValueCount, 1);
  assert.equal(result.alternatives[0].records.length, 2);
  assert.equal(result.alternatives[0].records[0].value, "  ＴＥＡ  ");
  const reversed = reviewMemoryAlternatives(doc, ["two", "one"], { now: "2026-01-04T00:00:00.000Z" });
  assert.equal(reversed.alternatives[0].value, result.alternatives[0].value);
  assert.deepEqual(reversed.alternatives[0].records.map((record) => record.id), ["one", "two"]);
});

test("does not allow candidates outside requested scope or expired candidates", () => {
  const doc = makeDocument([
    { id: "shop-a", value: "price 100" },
    { id: "shop-b", value: "price 900", scope: { kind: "business", key: "shop-b" } },
    { id: "expired", value: "price 50", expiresAt: "2026-01-03T00:00:00.000Z" }
  ]);
  assert.throws(() => reviewMemoryAlternatives(doc, ["shop-a", "shop-b"], {
    now: "2026-01-04T00:00:00.000Z",
    scope: { kind: "business", key: "shop-a" }
  }), /requested retrieval filters/);
  assert.throws(() => reviewMemoryAlternatives(doc, ["expired"], {
    now: "2026-01-04T00:00:00.000Z"
  }), /requested retrieval filters/);
});

test("rejects empty, duplicate, malformed, and oversized candidate lists", () => {
  const doc = makeDocument([{ id: "one", value: "price 100" }]);
  for (const ids of [[], ["one", "one"], [1], Array.from({ length: 101 }, (_, i) => String(i))]) {
    assert.throws(() => reviewMemoryAlternatives(doc, ids, { now: "2026-01-04T00:00:00.000Z" }));
  }
});

test("rejects cross-scope candidates and candidate ID accessors without executing them", () => {
  const doc = makeDocument([
    { id: "shop-a", value: "price 100" },
    { id: "shop-b", value: "price 900", scope: { kind: "business", key: "shop-b" } }
  ]);
  assert.throws(() => reviewMemoryAlternatives(doc, ["shop-a", "shop-b"], {
    now: "2026-01-04T00:00:00.000Z"
  }), /same memory type and scope/);

  let invoked = false;
  const hostile = [];
  Object.defineProperty(hostile, "0", {
    enumerable: true,
    get() {
      invoked = true;
      return "shop-a";
    }
  });
  hostile.length = 1;
  assert.throws(() => reviewMemoryAlternatives(doc, hostile, {
    now: "2026-01-04T00:00:00.000Z"
  }), /without accessors/);
  assert.equal(invoked, false);
});
