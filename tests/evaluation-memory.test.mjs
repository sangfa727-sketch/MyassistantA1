import test from "node:test";
import assert from "node:assert/strict";
import { runEvaluationSuite } from "../lib/evaluation/core.mjs";
import {
  createMemoryDocument, upsertMemoryRecord, retrieveMemoryRecords,
  expireMemoryRecords, consolidateMemoryRecords
} from "../lib/memory-core.mjs";

const at = "2026-01-01T00:00:00.000Z";
const baseRecord = (id, overrides = {}) => ({
  id, type: "user_preference", value: `value-${id}`,
  scope: { kind: "local", key: "profile-a" }, confidence: 1,
  source: "user_explicit", createdAt: at, updatedAt: at,
  expiresAt: null, version: 1, ...overrides
});

export const memoryEvaluationSuite = {
  id: "memory.retrieval-lifecycle",
  version: "1.0.0",
  cases: [
    {
      id: "scope-isolation",
      input: {
        records: [
          baseRecord("local"),
          baseRecord("business", { scope: { kind: "business", key: "shop-a" } })
        ],
        options: { now: "2026-01-02T00:00:00.000Z", scope: { kind: "local", key: "profile-a" } }
      },
      expected: ["local"]
    },
    {
      id: "type-filter",
      input: {
        records: [baseRecord("preference"), baseRecord("task", { type: "task" })],
        options: { now: "2026-01-02T00:00:00.000Z", type: "task" }
      },
      expected: ["task"]
    },
    {
      id: "confidence-inclusive-boundary",
      input: {
        records: [baseRecord("at-threshold", { confidence: 0.8 }), baseRecord("below", { confidence: 0.79 })],
        options: { now: "2026-01-02T00:00:00.000Z", minConfidence: 0.8 }
      },
      expected: ["at-threshold"]
    },
    {
      id: "expiry-exclusive-boundary",
      input: {
        records: [
          baseRecord("expires-now", { expiresAt: "2026-01-02T00:00:00.000Z" }),
          baseRecord("expires-later", { expiresAt: "2026-01-03T00:00:00.000Z" })
        ],
        options: { now: "2026-01-02T00:00:00.000Z" }
      },
      expected: ["expires-later"]
    },
    {
      id: "returned-record-isolation",
      input: { records: [baseRecord("isolated")], options: { now: "2026-01-02T00:00:00.000Z" } },
      expected: "profile-a"
    },
    {
      id: "expiry-lifecycle-revision",
      input: {
        records: [
          baseRecord("old", { expiresAt: "2026-01-02T00:00:00.000Z" }),
          baseRecord("future", { expiresAt: "2026-01-03T00:00:00.000Z" })
        ],
        now: "2026-01-02T00:00:00.000Z"
      },
      expected: { expiredIds: ["old"], revision: 3, remainingIds: ["future"] }
    },
    {
      id: "consolidation-provenance-boundary",
      input: {
        records: [
          baseRecord("mem-1", { value: " Tea ", confidence: 0.7 }),
          baseRecord("mem-2", { value: "tea", confidence: 0.9 }),
          baseRecord("mem-3", { value: "tea", source: "assistant_inferred", confidence: 1 })
        ]
      },
      expected: ["mem-2", "mem-3"]
    }
  ]
};

function evaluate(input, caseId) {
  let document = createMemoryDocument();
  for (const record of input.records) document = upsertMemoryRecord(document, record);

  if (caseId === "scope-isolation" || caseId === "type-filter" ||
      caseId === "confidence-inclusive-boundary" || caseId === "expiry-exclusive-boundary") {
    return retrieveMemoryRecords(document, input.options).map(record => record.id);
  }
  if (caseId === "returned-record-isolation") {
    const first = retrieveMemoryRecords(document, input.options);
    first[0].scope.key = "mutated";
    return retrieveMemoryRecords(document, input.options)[0].scope.key;
  }
  if (caseId === "expiry-lifecycle-revision") {
    const result = expireMemoryRecords(document, input.now);
    return {
      expiredIds: result.expiredIds,
      revision: result.document.revision,
      remainingIds: result.document.records.map(record => record.id)
    };
  }
  if (caseId === "consolidation-provenance-boundary") {
    return consolidateMemoryRecords(document).records.map(record => record.id);
  }
  throw new Error(`Unknown memory evaluation case: ${caseId}`);
}

test("memory retrieval and lifecycle evaluation fixtures pass", () => {
  const report = runEvaluationSuite(memoryEvaluationSuite, evaluate);
  assert.deepEqual(report.summary, {
    total: 7, passed: 7, failed: 0, errors: 0, passRate: 1
  });
  assert.ok(report.results.every(result => result.status === "passed"));
});

test("memory evaluation adapter rejects unknown cases without aborting the runner", () => {
  const report = runEvaluationSuite({
    id: "memory.adapter-guard",
    version: "1.0.0",
    cases: [{ id: "unknown", input: { records: [] }, expected: null }]
  }, evaluate);
  assert.equal(report.summary.errors, 1);
  assert.match(report.results[0].error.message, /Unknown memory evaluation case/);
});
