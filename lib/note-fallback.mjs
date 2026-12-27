export function readNoteFallback(storage, key) {
  let raw;
  try { raw = storage.getItem(key); }
  catch (error) { throw new Error("Browser storage cannot be read. Existing notes were left untouched.", { cause: error }); }
  if (raw === null) return { notes: [], categories: [] };
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (error) { throw new Error("Note fallback data is corrupted. It was preserved; no overwrite was attempted.", { cause: error }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Note fallback data has an invalid structure and was preserved.");
  if (!Array.isArray(parsed.notes) || !Array.isArray(parsed.categories)) throw new Error("Note fallback data is incomplete and was preserved; no overwrite was attempted.");
  return { notes: parsed.notes, categories: parsed.categories };
}

export function writeNoteFallback(storage, key, data) {
  try { storage.setItem(key, JSON.stringify(data)); }
  catch (error) { throw new Error("Browser storage could not save the note. Check storage permission and free space.", { cause: error }); }
}
