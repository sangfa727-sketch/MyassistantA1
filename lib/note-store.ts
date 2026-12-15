// Offline-first local store for A1 Notes.
// Notes live in IndexedDB on this device, so writing, reading, searching
// and calculating work with no connection at all. Nothing here talks to a
// server: cross-device sync needs account authentication first (see
// docs/note-system.md), and this layer must not pretend otherwise.

import { DEFAULT_CATEGORIES } from "./note-core.mjs";

export type NoteVersion = { at: number; title: string; content: string };

export type Note = {
  id: string;
  title: string;
  content: string;
  categoryId: string | null;
  tags: string[];
  color: string | null;
  pinned: boolean;
  favorite: boolean;
  archivedAt: number | null;
  trashedAt: number | null;
  reminderAt: number | null;
  journalDate: string | null; // YYYY-MM-DD for daily journal notes
  versions: NoteVersion[];
  createdAt: number;
  updatedAt: number;
};

export type NoteCategory = {
  id: string;
  name: string;
  nameMy?: string;
  icon: string;
  color: string;
  parentId: string | null;
};

export type NoteAttachment = {
  id: string;
  noteId: string;
  name: string;
  type: string;
  size: number;
  createdAt: number;
  blob: Blob;
};

const DB_NAME = "a1-notes";
const DB_VERSION = 1;
const FALLBACK_KEY = "a1-notes-fallback-v1";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("notes")) db.createObjectStore("notes", { keyPath: "id" });
      if (!db.objectStoreNames.contains("categories")) db.createObjectStore("categories", { keyPath: "id" });
      if (!db.objectStoreNames.contains("attachments")) {
        const store = db.createObjectStore("attachments", { keyPath: "id" });
        store.createIndex("noteId", "noteId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T> | Promise<T>
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      let request: IDBRequest<T> | Promise<T>;
      try {
        request = run(store);
      } catch (e) {
        reject(e);
        return;
      }
      if (request instanceof Promise) {
        request.then(resolve, reject);
      } else {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

const hasIdb = () => typeof indexedDB !== "undefined";

// localStorage fallback (private-mode browsers without IndexedDB).
// Attachments are not kept in fallback mode; notes and categories are.
type FallbackData = { notes: Note[]; categories: NoteCategory[] };
function readFallback(): FallbackData {
  try {
    const parsed = JSON.parse(localStorage.getItem(FALLBACK_KEY) || "{}");
    return { notes: parsed.notes || [], categories: parsed.categories || [] };
  } catch {
    return { notes: [], categories: [] };
  }
}
function writeFallback(data: FallbackData) {
  localStorage.setItem(FALLBACK_KEY, JSON.stringify(data));
}

export async function loadNotes(): Promise<Note[]> {
  if (!hasIdb()) return readFallback().notes;
  const notes = await tx<Note[]>("notes", "readonly", (s) => s.getAll() as IDBRequest<Note[]>);
  return notes.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveNote(note: Note): Promise<void> {
  if (!hasIdb()) {
    const data = readFallback();
    const i = data.notes.findIndex((n) => n.id === note.id);
    if (i >= 0) data.notes[i] = note;
    else data.notes.push(note);
    writeFallback(data);
    return;
  }
  await tx("notes", "readwrite", (s) => s.put(note));
}

export async function deleteNoteForever(id: string): Promise<void> {
  const attachments = await loadAttachments(id);
  for (const a of attachments) await deleteAttachment(a.id);
  if (!hasIdb()) {
    const data = readFallback();
    data.notes = data.notes.filter((n) => n.id !== id);
    writeFallback(data);
    return;
  }
  await tx("notes", "readwrite", (s) => s.delete(id));
}

export async function loadCategories(): Promise<NoteCategory[]> {
  let categories: NoteCategory[];
  if (!hasIdb()) {
    categories = readFallback().categories;
  } else {
    categories = await tx<NoteCategory[]>("categories", "readonly", (s) => s.getAll() as IDBRequest<NoteCategory[]>);
  }
  if (!categories.length) {
    categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    for (const c of categories) await saveCategory(c);
  }
  return categories;
}

export async function saveCategory(category: NoteCategory): Promise<void> {
  if (!hasIdb()) {
    const data = readFallback();
    const i = data.categories.findIndex((c) => c.id === category.id);
    if (i >= 0) data.categories[i] = category;
    else data.categories.push(category);
    writeFallback(data);
    return;
  }
  await tx("categories", "readwrite", (s) => s.put(category));
}

export async function deleteCategory(id: string): Promise<void> {
  if (!hasIdb()) {
    const data = readFallback();
    data.categories = data.categories.filter((c) => c.id !== id);
    writeFallback(data);
    return;
  }
  await tx("categories", "readwrite", (s) => s.delete(id));
}

export async function loadAttachments(noteId: string): Promise<NoteAttachment[]> {
  if (!hasIdb()) return [];
  return tx<NoteAttachment[]>("attachments", "readonly", (s) =>
    s.index("noteId").getAll(noteId) as IDBRequest<NoteAttachment[]>
  );
}

export async function loadAllAttachments(): Promise<NoteAttachment[]> {
  if (!hasIdb()) return [];
  return tx<NoteAttachment[]>("attachments", "readonly", (s) => s.getAll() as IDBRequest<NoteAttachment[]>);
}

export async function saveAttachment(attachment: NoteAttachment): Promise<void> {
  if (!hasIdb()) throw new Error("Attachments need IndexedDB, which this browser session does not provide.");
  await tx("attachments", "readwrite", (s) => s.put(attachment));
}

export async function deleteAttachment(id: string): Promise<void> {
  if (!hasIdb()) return;
  await tx("attachments", "readwrite", (s) => s.delete(id));
}

export function newNote(partial: Partial<Note> = {}): Note {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title: "",
    content: "",
    categoryId: "cat-quick",
    tags: [],
    color: null,
    pinned: false,
    favorite: false,
    archivedAt: null,
    trashedAt: null,
    reminderAt: null,
    journalDate: null,
    versions: [],
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}
