const STORAGE_KEY = "a1-memory";
const SCHEMA_VERSION = 1;
const MAX_SERIALIZED_LENGTH = 32_768;
const MAX_NOTES = 50;
const MAX_NOTE_LENGTH = 500;

function getBrowserStorage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function boundedString(value, maxLength) {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(normalized)) {
    return undefined;
  }
  return normalized;
}

export function normalizeA1Memory(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value.schemaVersion === SCHEMA_VERSION && value.preferences &&
    typeof value.preferences === "object" && !Array.isArray(value.preferences)
    ? value.preferences
    : value;
  const result = {};
  const userName = boundedString(source.userName, 80);
  const preferredLanguage = boundedString(source.preferredLanguage, 40);
  if (userName) result.userName = userName;
  if (preferredLanguage) result.preferredLanguage = preferredLanguage;
  if (source.responseStyle === "concise" || source.responseStyle === "detailed") {
    result.responseStyle = source.responseStyle;
  }
  if (Array.isArray(source.notes)) {
    const notes = [];
    for (const item of source.notes) {
      const note = boundedString(item, MAX_NOTE_LENGTH);
      if (note && !notes.includes(note)) notes.push(note);
      if (notes.length >= MAX_NOTES) break;
    }
    if (notes.length) result.notes = notes;
  }
  return result;
}

function resolveStorage(storage) {
  return storage === undefined ? getBrowserStorage() : storage;
}

export function loadMemory(storage) {
  const target = resolveStorage(storage);
  if (!target) return {};
  try {
    const serialized = target.getItem(STORAGE_KEY);
    if (!serialized || serialized.length > MAX_SERIALIZED_LENGTH) return {};
    const parsed = JSON.parse(serialized);
    return normalizeA1Memory(parsed);
  } catch {
    return {};
  }
}

export function saveMemory(memory, storage) {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    const normalized = normalizeA1Memory(memory);
    const serialized = JSON.stringify({ schemaVersion: SCHEMA_VERSION, preferences: normalized });
    if (serialized.length > MAX_SERIALIZED_LENGTH) return false;
    target.setItem(STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

export function clearMemory(storage) {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function memorySummary(memory) {
  const safe = normalizeA1Memory(memory);
  const parts = [];
  if (safe.userName) parts.push(`User name: ${safe.userName}`);
  if (safe.preferredLanguage) parts.push(`Preferred language: ${safe.preferredLanguage}`);
  if (safe.responseStyle) parts.push(`Response style: ${safe.responseStyle}`);
  if (safe.notes?.length) parts.push(`User notes: ${safe.notes.slice(0, 5).join("; ")}`);
  return parts.join("\n");
}

export const A1_MEMORY_LIMITS = Object.freeze({
  maxSerializedLength: MAX_SERIALIZED_LENGTH,
  maxNotes: MAX_NOTES,
  maxNoteLength: MAX_NOTE_LENGTH,
  maxUserNameLength: 80,
  maxPreferredLanguageLength: 40
});
