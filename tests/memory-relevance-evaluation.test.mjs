import test from "node:test";
import assert from "node:assert/strict";
import { runEvaluationSuite } from "../lib/evaluation/core.mjs";
import { createMemoryDocument, upsertMemoryRecord } from "../lib/memory-core.mjs";
import { rankMemoryRecords } from "../lib/memory-relevance.mjs";

const now = "2026-01-10T00:00:00.000Z";
const baseRecord = (id, value, overrides = {}) => ({
  id, type: "project_context", value,
  scope: { kind: "local", key: "profile-a" }, confidence: 1,
  source: "user_explicit", createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z", expiresAt: null, version: 1,
  ...overrides
});

function makeDocument(records) {
  return records.reduce(upsertMemoryRecord, createMemoryDocument());
}

export const memoryRelevanceEvaluationSuite = {
  id: "memory.relevance-ranking",
  version: "1.0.0",
  cases: [
    {
      id: "exact-phrase-first",
      input: { query: "stock purchase", records: [
        baseRecord("partial", "purchase of inventory"),
        baseRecord("exact", "Stock purchase workflow")
      ] },
      expected: ["exact", "partial"]
    },
    {
      id: "token-coverage-order",
      input: { query: "supplier payment terms", records: [
        baseRecord("one", "supplier payment"),
        baseRecord("two", "supplier payment terms"),
        baseRecord("zero", "customer profile")
      ] },
      expected: ["two", "one"]
    },
    {
      id: "no-unmatched-records",
      input: { query: "inventory", records: [
        baseRecord("match", "Inventory count"),
        baseRecord("miss", "Customer address")
      ] },
      expected: ["match"]
    },
    {
      id: "stable-tie-breakers",
      input: { query: "sales", records: [
        baseRecord("z-id", "sales report"),
        baseRecord("a-id", "sales report")
      ] },
      expected: ["a-id", "z-id"]
    },
    {
      id: "scope-and-expiry-filters",
      input: { query: "stock", records: [
        baseRecord("local", "stock report"),
        baseRecord("other-scope", "stock report", { scope: { kind: "business", key: "shop-b" } }),
        baseRecord("expired", "stock report", { expiresAt: "2026-01-09T00:00:00.000Z" })
      ], options: { now, scope: { kind: "local", key: "profile-a" } } },
      expected: ["local"]
    },
    {
      id: "confidence-filter",
      input: { query: "budget", records: [
        baseRecord("high", "budget plan", { confidence: 0.9 }),
        baseRecord("low", "budget plan", { confidence: 0.4 })
      ], options: { now, minConfidence: 0.8 } },
      expected: ["high"]
    },
    {
      id: "confidence-breaks-equal-relevance",
      input: { query: "margin", records: [
        baseRecord("low", "margin analysis", { confidence: 0.5 }),
        baseRecord("high", "margin analysis", { confidence: 0.9 })
      ] },
      expected: ["high", "low"]
    },
    {
      id: "unicode-normalization",
      input: { query: "café", records: [
        baseRecord("accented", "Cafe\u0301 sales"),
        baseRecord("unrelated", "tea sales")
      ] },
      expected: ["accented"]
    }
  ]
};

function evaluate(input) {
  return rankMemoryRecords(makeDocument(input.records), input.query, {
    now: input.options?.now ?? now,
    ...(input.options ?? {})
  }).map((record) => record.id);
}

test("memory relevance and ranking evaluation fixtures pass", () => {
  const report = runEvaluationSuite(memoryRelevanceEvaluationSuite, evaluate);
  assert.deepEqual(report.summary, {
    total: 8, passed: 8, failed: 0, errors: 0, passRate: 1
  });
  assert.ok(report.results.every((result) => result.status === "passed"));
});

test("memory relevance rejects empty, oversized, and tokenless queries", () => {
  const document = makeDocument([baseRecord("one", "one memory")]);
  assert.throws(() => rankMemoryRecords(document, ""), /non-empty query/);
  assert.throws(() => rankMemoryRecords(document, "x".repeat(501)), /500 characters/);
  assert.throws(() => rankMemoryRecords(document, "!!!"), /letter or number/);
});

test("phrase bonus requires contiguous token boundaries and order", () => {
  const document = makeDocument([
    baseRecord("substring", "prestock purchase record"),
    baseRecord("exact", "stock purchase record"),
    baseRecord("reversed", "purchase stock record")
  ]);
  const results = rankMemoryRecords(document, "stock purchase", { now });
  assert.deepEqual(results.map((record) => record.id), ["exact", "reversed", "substring"]);
  assert.equal(results[0].score, 1);
  assert.equal(results[1].score, 0.7);
  assert.equal(results[2].score, 0.35);
});

test("ranking results do not expose mutable references to stored records", () => {
  const document = makeDocument([baseRecord("one", "stock inventory")]);
  const result = rankMemoryRecords(document, "stock", { now });
  result[0].scope.key = "mutated";
  assert.equal(rankMemoryRecords(document, "stock", { now })[0].scope.key, "profile-a");
});
