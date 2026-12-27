const SCHEMA_VERSION = 1;
const MAX_RECORDS = 500;
const MAX_VALUE_LENGTH = 2_000;
const MAX_SCOPE_KEY_LENGTH = 128;
const MEMORY_TYPES = new Set([
  "user_preference",
  "personal_fact",
  "project_context",
  "business_knowledge",
  "decision",
  "task"
]);
const SCOPE_TYPES = new Set(["local", "user", "project", "business"]);
const SOURCES = new Set(["user_explicit", "user_confirmed", "assistant_inferred"]);
const DOCUMENT_KEYS = ["schemaVersion", "revision", "records"];
const RECORD_KEYS = [
  "id", "type", "value", "scope", "confidence", "source",
  "createdAt", "updatedAt", "expiresAt", "version"
];
const SCOPE_KEYS = ["kind", "key"];

function isPlainDataObject(value, allowedKeys) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== allowedKeys.length || ownKeys.some((key) => typeof key !== "string" || !allowedKeys.includes(key))) return false;
  const keys = ownKeys;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return false;
  }
  return true;
}

function isDensePlainArray(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== value.length + 1 || !ownKeys.includes("length")) return false;
  const keys = ownKeys.filter((key) => key !== "length");
  if (keys.length !== value.length || keys.some((key) => typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key))) return false;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return false;
  }
  return true;
}

function isIsoDate(value) {
  if (typeof value !== "string" || value.length > 40) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validateScope(scope) {
  return isPlainDataObject(scope, SCOPE_KEYS)
    && SCOPE_TYPES.has(scope.kind)
    && typeof scope.key === "string"
    && scope.key.length > 0
    && scope.key.length <= MAX_SCOPE_KEY_LENGTH
    && !/[\u0000-\u001f\u007f]/.test(scope.key);
}

function validateRecord(record) {
  if (!isPlainDataObject(record, RECORD_KEYS)) return false;
  if (typeof record.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(record.id)) return false;
  if (!MEMORY_TYPES.has(record.type)) return false;
  if (typeof record.value !== "string" || !record.value.trim() || record.value.length > MAX_VALUE_LENGTH) return false;
  if (!validateScope(record.scope)) return false;
  if (typeof record.confidence !== "number" || !Number.isFinite(record.confidence) || record.confidence < 0 || record.confidence > 1) return false;
  if (!SOURCES.has(record.source)) return false;
  if (!isIsoDate(record.createdAt) || !isIsoDate(record.updatedAt)) return false;
  if (Date.parse(record.updatedAt) < Date.parse(record.createdAt)) return false;
  if (record.expiresAt !== null && (!isIsoDate(record.expiresAt) || Date.parse(record.expiresAt) <= Date.parse(record.createdAt))) return false;
  if (!Number.isSafeInteger(record.version) || record.version < 1) return false;
  return true;
}

function cloneRecord(record) {
  return {
    id: record.id,
    type: record.type,
    value: record.value,
    scope: { kind: record.scope.kind, key: record.scope.key },
    confidence: record.confidence,
    source: record.source,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    version: record.version
  };
}

function assertDocument(document) {
  const result = validateMemoryDocument(document);
  if (!result.ok) throw new TypeError(result.error);
  return result.value;
}

export function createMemoryDocument() {
  return { schemaVersion: SCHEMA_VERSION, revision: 0, records: [] };
}

export function validateMemoryDocument(document) {
  if (!isPlainDataObject(document, DOCUMENT_KEYS)) return { ok: false, error: "Memory document must be a plain data object with the exact schema keys." };
  if (document.schemaVersion !== SCHEMA_VERSION) return { ok: false, error: "Unsupported memory schema version." };
  if (!Number.isSafeInteger(document.revision) || document.revision < 0) return { ok: false, error: "Invalid memory revision." };
  if (!isDensePlainArray(document.records) || document.records.length > MAX_RECORDS) return { ok: false, error: "Memory records must be a dense array within the record limit." };
  const ids = new Set();
  const records = [];
  for (const record of document.records) {
    if (!validateRecord(record)) return { ok: false, error: "Memory record failed schema validation." };
    if (ids.has(record.id)) return { ok: false, error: "Memory record IDs must be unique." };
    ids.add(record.id);
    records.push(cloneRecord(record));
  }
  return { ok: true, value: { schemaVersion: SCHEMA_VERSION, revision: document.revision, records } };
}

export function parseMemoryDocument(serialized) {
  if (typeof serialized !== "string" || serialized.length > 2_000_000) return { ok: false, error: "Serialized memory is invalid or too large." };
  try {
    return validateMemoryDocument(JSON.parse(serialized));
  } catch {
    return { ok: false, error: "Serialized memory is not valid JSON." };
  }
}

export function upsertMemoryRecord(document, input) {
  const current = assertDocument(document);
  if (!validateRecord(input)) throw new TypeError("Memory record failed schema validation.");
  const index = current.records.findIndex((record) => record.id === input.id);
  if (index === -1 && current.records.length >= MAX_RECORDS) throw new RangeError("Memory record limit reached.");
  const nextRecord = cloneRecord(input);
  if (index >= 0) {
    const previous = current.records[index];
    if (nextRecord.type !== previous.type || nextRecord.scope.kind !== previous.scope.kind || nextRecord.scope.key !== previous.scope.key || nextRecord.source !== previous.source) {
      throw new TypeError("Memory type, scope, and provenance are immutable for an existing record.");
    }
    if (Date.parse(nextRecord.updatedAt) < Date.parse(previous.updatedAt)) throw new RangeError("Memory updates cannot move backwards in time.");
    nextRecord.createdAt = previous.createdAt;
    nextRecord.version = previous.version + 1;
    current.records[index] = nextRecord;
  } else {
    current.records.push(nextRecord);
  }
  current.revision += 1;
  return current;
}

export function retrieveMemoryRecords(document, options = {}) {
  const current = assertDocument(document);
  if (options.type !== undefined && !MEMORY_TYPES.has(options.type)) throw new TypeError("A valid memory type is required.");
  if (options.scope !== undefined && !validateScope(options.scope)) throw new TypeError("A valid memory scope is required.");
  if (options.minConfidence !== undefined && (typeof options.minConfidence !== "number" || !Number.isFinite(options.minConfidence) || options.minConfidence < 0 || options.minConfidence > 1)) {
    throw new TypeError("Minimum confidence must be between zero and one.");
  }
  const now = options.now === undefined ? Date.now() : (isIsoDate(options.now) ? Date.parse(options.now) : NaN);
  if (!Number.isFinite(now)) throw new TypeError("A valid retrieval time is required.");
  return current.records.filter((record) => {
    if (record.expiresAt !== null && Date.parse(record.expiresAt) <= now) return false;
    if (options.type !== undefined && record.type !== options.type) return false;
    if (options.scope !== undefined && (record.scope.kind !== options.scope.kind || record.scope.key !== options.scope.key)) return false;
    if (options.minConfidence !== undefined && record.confidence < options.minConfidence) return false;
    return true;
  }).map(cloneRecord);
}

export function expireMemoryRecords(document, now = new Date().toISOString()) {
  const current = assertDocument(document);
  const timestamp = isIsoDate(now) ? Date.parse(now) : NaN;
  if (!Number.isFinite(timestamp)) throw new TypeError("A valid expiry time is required.");
  const expiredIds = current.records.filter((record) => record.expiresAt !== null && Date.parse(record.expiresAt) <= timestamp).map((record) => record.id);
  if (!expiredIds.length) return { document: current, expiredIds };
  const expired = new Set(expiredIds);
  return {
    document: { ...current, revision: current.revision + 1, records: current.records.filter((record) => !expired.has(record.id)) },
    expiredIds
  };
}

export function deleteMemoryRecord(document, id) {
  const current = assertDocument(document);
  const records = current.records.filter((record) => record.id !== id);
  if (records.length === current.records.length) return current;
  return { ...current, revision: current.revision + 1, records };
}

export function consolidateMemoryRecords(document) {
  const current = assertDocument(document);
  const chosen = new Map();
  for (const record of current.records) {
    const key = [record.type, record.scope.kind, record.scope.key, record.source, record.value.trim().toLowerCase(), record.expiresAt].join("\u0000");
    const previous = chosen.get(key);
    if (!previous || record.confidence > previous.confidence ||
      (record.confidence === previous.confidence && Date.parse(record.updatedAt) > Date.parse(previous.updatedAt))) {
      chosen.set(key, record);
    }
  }
  const records = [...chosen.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (records.length === current.records.length) return current;
  return { ...current, revision: current.revision + 1, records: records.map(cloneRecord) };
}

export function exportMemoryDocument(document) {
  return JSON.stringify(assertDocument(document));
}

export const MEMORY_SCHEMA_VERSION = SCHEMA_VERSION;
export const MEMORY_LIMITS = Object.freeze({ maxRecords: MAX_RECORDS, maxValueLength: MAX_VALUE_LENGTH, maxScopeKeyLength: MAX_SCOPE_KEY_LENGTH });
