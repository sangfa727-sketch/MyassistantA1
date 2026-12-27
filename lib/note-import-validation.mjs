const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_DATA_URL_LENGTH = 14 * 1024 * 1024;

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function fail(message) {
  throw new Error(message);
}
function optionalString(value, field) {
  if (value !== undefined && typeof value !== "string") fail(`Backup ${field} format မမှန်ပါ။`);
}
function optionalNullableString(value, field) {
  if (value !== undefined && value !== null && typeof value !== "string") fail(`Backup ${field} format မမှန်ပါ။`);
}
function optionalBoolean(value, field) {
  if (value !== undefined && typeof value !== "boolean") fail(`Backup ${field} format မမှန်ပါ။`);
}
function optionalTimestamp(value, field) {
  if (value !== undefined && value !== null && (!Number.isFinite(value) || value < 0)) fail(`Backup ${field} timestamp မမှန်ပါ။`);
}
function uniqueId(value, field, seen) {
  if (typeof value !== "string" || !value.trim() || seen.has(value)) fail(`Backup ${field} record မမှန်ပါ သို့မဟုတ် ID ထပ်နေပါသည်။`);
  seen.add(value);
}

/**
 * Validate a version-1 A1 note backup before any records are written.
 * Older v1 records may omit fields added later; present fields must still
 * have the expected type. Unknown category parents are normalized by the
 * importer, while cycles inside the imported hierarchy are rejected.
 */
export function validateNoteBackupData(data) {
  if (!record(data) || data.kind !== "a1-note-backup" || !Array.isArray(data.notes)) {
    fail("Backup format မမှန်ပါ။");
  }
  if (data.version !== undefined && data.version !== 1) fail("Backup version ကို မထောက်ပံ့ပါ။");
  const categories = data.categories === undefined || data.categories === null ? [] : data.categories;
  const attachments = data.attachments === undefined || data.attachments === null ? [] : data.attachments;
  if (!Array.isArray(categories) || !Array.isArray(attachments)) {
    fail("Backup categories/attachments format မမှန်ပါ။");
  }

  const categoryIds = new Set();
  const parentById = new Map();
  for (const category of categories) {
    if (!record(category)) fail("Backup category record မမှန်ပါ။");
    uniqueId(category.id, "category", categoryIds);
    if (typeof category.name !== "string") fail("Backup category name မမှန်ပါ။");
    optionalString(category.nameMy, "category nameMy");
    optionalString(category.icon, "category icon");
    optionalString(category.color, "category color");
    optionalNullableString(category.parentId, "category parentId");
    parentById.set(category.id, category.parentId || null);
  }

  // A cycle can make hierarchy traversal/rendering loop indefinitely.
  const visited = new Set();
  for (const startId of categoryIds) {
    if (visited.has(startId)) continue;
    const path = [];
    const inPath = new Set();
    let currentId = startId;
    while (currentId && parentById.has(currentId) && !visited.has(currentId)) {
      if (inPath.has(currentId)) fail("Backup category hierarchy တွင် parent cycle ရှိနေပါသည်။");
      inPath.add(currentId);
      path.push(currentId);
      currentId = parentById.get(currentId);
    }
    for (const id of path) visited.add(id);
  }

  const noteIds = new Set();
  for (const note of data.notes) {
    if (!record(note)) fail("Backup note record မမှန်ပါ။");
    uniqueId(note.id, "note", noteIds);
    if (typeof note.title !== "string" || typeof note.content !== "string") fail("Backup note title/content မမှန်ပါ။");
    optionalNullableString(note.categoryId, "note categoryId");
    if (note.tags !== undefined && (!Array.isArray(note.tags) || note.tags.some((tag) => typeof tag !== "string"))) {
      fail("Backup note tags မမှန်ပါ။");
    }
    optionalNullableString(note.color, "note color");
    for (const field of ["pinned", "favorite"]) optionalBoolean(note[field], `note ${field}`);
    for (const field of ["archivedAt", "trashedAt", "reminderAt", "createdAt", "updatedAt"]) optionalTimestamp(note[field], `note ${field}`);
    if (note.journalDate !== undefined && note.journalDate !== null) {
      if (typeof note.journalDate !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(note.journalDate)) {
        fail("Backup note journalDate မမှန်ပါ။");
      }
      const date = new Date(`${note.journalDate}T00:00:00.000Z`);
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== note.journalDate) {
        fail("Backup note journalDate calendar date မမှန်ပါ။");
      }
    }
    if (note.versions !== undefined) {
      if (!Array.isArray(note.versions)) fail("Backup note versions မမှန်ပါ။");
      for (const version of note.versions) {
        if (!record(version) || typeof version.title !== "string" || typeof version.content !== "string" ||
            !Number.isFinite(version.at) || version.at < 0) fail("Backup note version record မမှန်ပါ။");
      }
    }
  }

  const attachmentIds = new Set();
  for (const attachment of attachments) {
    if (!record(attachment) || typeof attachment.noteId !== "string" ||
        !noteIds.has(attachment.noteId) || typeof attachment.name !== "string" ||
        typeof attachment.dataUrl !== "string" || attachment.dataUrl.length > MAX_DATA_URL_LENGTH) {
      fail("Backup attachment record မမှန်ပါ သို့မဟုတ် သက်ဆိုင်ရာ Note မရှိပါ။");
    }
    if (attachment.id !== undefined) uniqueId(attachment.id, "attachment", attachmentIds);
    optionalString(attachment.type, "attachment type");
    optionalTimestamp(attachment.createdAt, "attachment createdAt");
    if (attachment.size !== undefined && (!Number.isFinite(attachment.size) || attachment.size < 0)) {
      fail("Backup attachment size မမှန်ပါ။");
    }
    const match = attachment.dataUrl.match(/^data:[^;,]+;base64,([A-Za-z0-9+/]*={0,2})$/);
    if (!match) fail(`Attachment "${attachment.name}" Data URL မမှန်ပါ။`);
    const encoded = match[1];
    const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
    const decodedSize = Math.floor(encoded.length * 3 / 4) - padding;
    if (decodedSize > MAX_ATTACHMENT_BYTES) fail(`Attachment "${attachment.name}" သည် 10 MB ထက်ကြီးနေပါသည်။`);
  }
  return { categories, attachments };
}
