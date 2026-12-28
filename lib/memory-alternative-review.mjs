import { retrieveMemoryRecords } from "./memory-core.mjs";

function normalizeValue(value) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("und");
}

function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Produce an auditable review of caller-selected retrieval candidates.
 * This function never decides which alternative is true or authoritative.
 */
export function reviewMemoryAlternatives(document, candidateIds, options = {}) {
  if (!Array.isArray(candidateIds) || candidateIds.length === 0 ||
      candidateIds.length > 100 ||
      candidateIds.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(candidateIds).size !== candidateIds.length) {
    throw new TypeError("A non-empty list of up to 100 unique candidate IDs is required.");
  }

  const eligible = retrieveMemoryRecords(document, options);
  const byId = new Map(eligible.map((record) => [record.id, record]));
  const missing = candidateIds.filter((id) => !byId.has(id));
  if (missing.length) {
    throw new RangeError("Every candidate must exist within the requested retrieval filters.");
  }

  const groups = new Map();
  for (const id of candidateIds) {
    const record = byId.get(id);
    const key = normalizeValue(record.value);
    const group = groups.get(key) ?? [];
    group.push({
      id: record.id,
      value: record.value,
      type: record.type,
      scope: { ...record.scope },
      provenance: record.source,
      confidence: record.confidence,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      version: record.version
    });
    groups.set(key, group);
  }

  const alternatives = [...groups.entries()]
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([, records]) => ({
      value: records[0].value,
      records: records.sort((a, b) => compareStrings(a.id, b.id))
    }));

  return {
    status: alternatives.length > 1 ? "multiple_alternatives" : "single_alternative",
    candidateCount: candidateIds.length,
    distinctValueCount: alternatives.length,
    requiresHumanOrPolicyReview: alternatives.length > 1,
    selectedCandidateId: null,
    alternatives
  };
}
