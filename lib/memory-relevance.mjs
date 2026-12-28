import { retrieveMemoryRecords } from "./memory-core.mjs";

function normalizeText(value) {
  return value.normalize("NFKC").toLocaleLowerCase("und").trim();
}

function tokenizeWords(value) {
  return normalizeText(value).match(/[\\p{L}\\p{N}]+/gu) ?? [];
}

function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Deterministic lexical ranking for memory records.
 * This is not semantic search: synonyms and inferred intent are intentionally unsupported.
 */
export function rankMemoryRecords(document, query, options = {}) {
  if (typeof query !== "string" || !query.trim() || query.length > 500) {
    throw new TypeError("A non-empty query of at most 500 characters is required.");
  }

  const queryText = normalizeText(query);
  const queryWords = tokenizeWords(queryText);
  const queryTerms = [...new Set(queryWords)];
  if (!queryTerms.length) throw new TypeError("The query must contain at least one letter or number.");

  const candidates = retrieveMemoryRecords(document, options);
  const ranked = [];

  for (const record of candidates) {
    const valueWords = tokenizeWords(record.value);
    const valueTerms = new Set(valueWords);
    const matchedTerms = queryTerms.filter((term) => valueTerms.has(term));
    if (!matchedTerms.length) continue;

    const coverage = matchedTerms.length / queryTerms.length;
    const phraseStart = valueWords.findIndex((_, index) =>
      queryWords.length <= valueWords.length - index &&
      queryWords.every((term, offset) => term === valueWords[index + offset])
    );
    const phraseMatch = phraseStart !== -1;
    const score = Number((coverage * 0.7 + (phraseMatch ? 0.3 : 0)).toFixed(6));
    ranked.push({ record, score, matchedTerms });
  }

  ranked.sort((a, b) =>
    b.score - a.score ||
    b.record.confidence - a.record.confidence ||
    compareStrings(b.record.updatedAt, a.record.updatedAt) ||
    compareStrings(a.record.id, b.record.id)
  );

  return ranked.map(({ record, score, matchedTerms }) => ({
    ...record,
    score,
    matchedTerms
  }));
}
