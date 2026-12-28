import test from "node:test";
import assert from "node:assert/strict";
import { runEvaluationSuite } from "../lib/evaluation/core.mjs";
import { createMemoryDocument, upsertMemoryRecord } from "../lib/memory-core.mjs";
import { rankMemoryRecords } from "../lib/memory-relevance.mjs";

const now = "2026-01-10T00:00:00.000Z";
const record = (id, value, overrides = {}) => ({
  id,
  type: "business_knowledge",
  value,
  scope: { kind: "business", key: "shop-a" },
  confidence: 0.8,
  source: "user_explicit",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  expiresAt: null,
  version: 1,
  ...overrides
});

function makeDocument(records) {
  return records.reduce(upsertMemoryRecord, createMemoryDocument());
}

export const memoryAmbiguityConflictEvaluationSuite = {
  id: "memory.ambiguity-conflicts",
  version: "1.0.0",
  cases: [
    {
      id: "ambiguous-query-retains-distinct-candidates",
      input: {
        query: "supplier terms",
        records: [
          record("payment", "supplier payment terms"),
          record("delivery", "supplier delivery terms"),
          record("return", "supplier return terms")
        ]
      },
      expected: ["delivery", "payment", "return"]
    },
    {
      id: "competing-values-remain-visible",
      input: {
        query: "monthly revenue target",
        records: [
          record("target-10k", "monthly revenue target 10000"),
          record("target-12k", "monthly revenue target 12000")
        ]
      },
      expected: ["target-10k", "target-12k"]
    },
    {
      id: "confidence-orders-equal-relevance-not-truth",
      input: {
        query: "credit limit",
        records: [
          record("low-confidence", "customer credit limit 5000", { confidence: 0.5 }),
          record("high-confidence", "customer credit limit 5000", { confidence: 0.95 })
        ]
      },
      expected: ["high-confidence", "low-confidence"]
    },
    {
      id: "newer-update-breaks-equal-confidence-tie",
      input: {
        query: "supplier discount",
        records: [
          record("older", "supplier discount policy", { updatedAt: "2026-01-02T00:00:00.000Z" }),
          record("newer", "supplier discount policy", { updatedAt: "2026-01-03T00:00:00.000Z" })
        ]
      },
      expected: ["newer", "older"]
    },
    {
      id: "id-breaks-complete-ranking-tie",
      input: {
        query: "stock reorder point",
        records: [
          record("z-record", "stock reorder point"),
          record("a-record", "stock reorder point")
        ]
      },
      expected: ["a-record", "z-record"]
    },
    {
      id: "scope-isolation-with-competing-facts",
      input: {
        query: "selling price",
        records: [
          record("shop-a", "selling price 1500"),
          record("shop-b", "selling price 1800", { scope: { kind: "business", key: "shop-b" } })
        ],
        options: { scope: { kind: "business", key: "shop-a" } }
      },
      expected: ["shop-a"]
    }
  ]
};

function evaluate(input) {
  return rankMemoryRecords(makeDocument(input.records), input.query, {
    now,
    ...(input.options ?? {})
  }).map((item) => item.id);
}

test("memory ambiguity and competing-fact evaluation fixtures pass", () => {
  const report = runEvaluationSuite(memoryAmbiguityConflictEvaluationSuite, evaluate);
  assert.deepEqual(report.summary, {
    total: 6, passed: 6, failed: 0, errors: 0, passRate: 1
  });
  assert.ok(report.results.every((result) => result.status === "passed"));
});

test("ambiguous queries retain all matching alternatives with evidence", () => {
  const results = rankMemoryRecords(
    makeDocument([
      record("payment", "supplier payment terms"),
      record("delivery", "supplier delivery terms"),
      record("return", "supplier return terms")
    ]),
    "supplier terms",
    { now }
  );

  assert.equal(results.length, 3);
  assert.ok(results.every((item) => item.matchedTerms.includes("supplier") && item.matchedTerms.includes("terms")));
});

test("competing facts are ranked but not silently consolidated or rewritten", () => {
  const document = makeDocument([
    record("target-10k", "monthly revenue target 10000"),
    record("target-12k", "monthly revenue target 12000", {
      updatedAt: "2026-01-03T00:00:00.000Z"
    })
  ]);

  const results = rankMemoryRecords(document, "monthly revenue target", { now });
  assert.equal(results.length, 2);
  assert.deepEqual(new Set(results.map((item) => item.value)), new Set([
    "monthly revenue target 10000",
    "monthly revenue target 12000"
  ]));
  assert.equal(document.records.length, 2);
});
