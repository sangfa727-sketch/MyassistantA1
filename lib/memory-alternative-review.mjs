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
  if (!Array.isArray(candidateIds) || Object.getPrototypeOf(candidateIds) !== Array.prototype ||
      candidateIds.length === 0 || candidateIds.length > 100) {
    throw new TypeError("A plain list of up to 100 unique candidate IDs is required.");
  }
  const ownKeys = Reflect.ownKeys(candidateIds);
  if (ownKeys.length !== candidateIds.length + 1 || !ownKeys.includes("length")) {
    throw new TypeError("Candidate IDs must be a dense data array.");
  }
  const ids = [];
  for (let index = 0; index < candidateIds.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(candidateIds, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor) ||
        typeof descriptor.value !== "string" || !descriptor.value.trim()) {
      throw new TypeError("Candidate IDs must be non-empty strings without accessors.");
    }
    ids.push(descriptor.value);
  }
  if (new Set(ids).size !== ids.length) {
    throw new TypeError("Candidate IDs must be unique.");
  }

  const eligible = retrieveMemoryRecords(document, options);
  const byId = new Map(eligible.map((record) => [record.id, record]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) {
    throw new RangeError("Every candidate must exist within the requested retrieval filters.");
  }

  const selected = ids.map((id) => byId.get(id));
  const first = selected[0];
  if (selected.some((record) =>
    record.type !== first.type ||
    record.scope.kind !== first.scope.kind ||
    record.scope.key !== first.scope.key
  )) {
    throw new TypeError("Alternative candidates must share the same memory type and scope.");
  }

  const groups = new Map();
  for (const id of ids) {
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
    .map(([, records]) => {
      records.sort((a, b) => compareStrings(a.id, b.id));
      return { value: records[0].value, records };
    });

  return {
    status: alternatives.length > 1 ? "multiple_alternatives" : "single_alternative",
    candidateCount: ids.length,
    distinctValueCount: alternatives.length,
    requiresHumanOrPolicyReview: alternatives.length > 1,
    selectedCandidateId: null,
    alternatives
  };
}
