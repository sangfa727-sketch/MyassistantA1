import test from "node:test";
import assert from "node:assert/strict";
import { validateNoteBackupData } from "../lib/note-import-validation.mjs";

const note = (overrides = {}) => ({
  id: "n1", title: "", content: "hello", categoryId: null, tags: [],
  color: null, pinned: false, favorite: false, archivedAt: null,
  trashedAt: null, reminderAt: null, journalDate: null, versions: [],
  createdAt: 100, updatedAt: 100, ...overrides,
});
const category = (overrides = {}) => ({
  id: "c1", name: "General", icon: "📁", color: "#123456", parentId: null, ...overrides,
});
const backup = (overrides = {}) => ({
  kind: "a1-note-backup", version: 1, notes: [note()], categories: [], attachments: [], ...overrides,
});

test("accepts current v1 backups and older v1 records with omitted optional fields", () => {
  assert.deepEqual(validateNoteBackupData(backup()), { categories: [], attachments: [] });
  assert.deepEqual(validateNoteBackupData(backup({
    notes: [{ id: "old", title: "Old", content: "body" }],
    categories: [{ id: "old-cat", name: "Old category" }],
  })).categories.length, 1);
});

test("accepts valid journal dates and rejects impossible calendar dates", () => {
  assert.doesNotThrow(() => validateNoteBackupData(backup({ notes: [note({ journalDate: "2026-12-28" })] })));
  assert.throws(() => validateNoteBackupData(backup({ notes: [note({ journalDate: "2026-02-30" })] })));
});

test("rejects malformed note field types and invalid timestamps", () => {
  for (const bad of [
    note({ tags: ["ok", 2] }),
    note({ pinned: "true" }),
    note({ favorite: 1 }),
    note({ versions: {} }),
    note({ versions: [{ at: -1, title: "x", content: "y" }] }),
    note({ createdAt: Infinity }),
    note({ journalDate: "2026-13-40" }),
  ]) assert.throws(() => validateNoteBackupData(backup({ notes: [bad] })));
});

test("rejects malformed categories, duplicate IDs, and parent cycles", () => {
  assert.throws(() => validateNoteBackupData(backup({ categories: [category({ icon: 4 })] })));
  assert.throws(() => validateNoteBackupData(backup({ categories: [category(), category()] })));
  assert.throws(() => validateNoteBackupData(backup({ categories: [
    category({ id: "a", parentId: "b" }), category({ id: "b", parentId: "a" }),
  ] })));
});

test("allows an unknown parent to be normalized by the importer", () => {
  assert.equal(validateNoteBackupData(backup({ categories: [category({ parentId: "existing-category" })] })).categories.length, 1);
});

test("rejects malformed, orphaned, duplicate, and oversized attachments", () => {
  const valid = { id: "a1", noteId: "n1", name: "a.txt", type: "text/plain", size: 1, createdAt: 100, dataUrl: "data:text/plain;base64,YQ==" };
  assert.equal(validateNoteBackupData(backup({ attachments: [valid] })).attachments.length, 1);
  assert.throws(() => validateNoteBackupData(backup({ attachments: [{ ...valid, noteId: "missing" }] })));
  assert.throws(() => validateNoteBackupData(backup({ attachments: [{ ...valid, dataUrl: "data:text/plain,raw" }] })));
  assert.throws(() => validateNoteBackupData(backup({ attachments: [valid, valid] })));
  const oversized = "A".repeat(Math.ceil(10 * 1024 * 1024 * 4 / 3) + 4);
  assert.throws(() => validateNoteBackupData(backup({ attachments: [{ ...valid, dataUrl: `data:application/octet-stream;base64,${oversized}` }] })));
});

test("rejects unsupported backup versions and malformed collections", () => {
  assert.throws(() => validateNoteBackupData(backup({ version: 2 })));
  assert.throws(() => validateNoteBackupData(backup({ categories: {} })));
  assert.throws(() => validateNoteBackupData(null));
});
