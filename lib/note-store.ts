// Offline-first local store for A1 Notes.
// Notes stay on this device. This module never sends note data to a server.
import { DEFAULT_CATEGORIES } from "./note-core.mjs";
import { readNoteFallback, writeNoteFallback } from "./note-fallback.mjs";

export type NoteVersion = { at: number; title: string; content: string };
export type Note = {
  id: string; title: string; content: string; categoryId: string | null; tags: string[];
  color: string | null; pinned: boolean; favorite: boolean; archivedAt: number | null;
  trashedAt: number | null; reminderAt: number | null; journalDate: string | null;
  versions: NoteVersion[]; createdAt: number; updatedAt: number;
};
export type NoteCategory = {
  id: string; name: string; nameMy?: string; icon: string; color: string; parentId: string | null;
};
export type NoteAttachment = {
  id: string; noteId: string; name: string; type: string; size: number; createdAt: number; blob: Blob;
};

const DB_NAME = "a1-notes";
const DB_VERSION = 1;
const FALLBACK_KEY = "a1-notes-fallback-v1";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    let settled = false;
    try {
      if (typeof indexedDB === "undefined") throw new Error("IndexedDB is unavailable.");
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("notes")) db.createObjectStore("notes", { keyPath: "id" });
      if (!db.objectStoreNames.contains("categories")) db.createObjectStore("categories", { keyPath: "id" });
      if (!db.objectStoreNames.contains("attachments")) {
        const store = db.createObjectStore("attachments", { keyPath: "id" });
        store.createIndex("noteId", "noteId", { unique: false });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (settled) { db.close(); return; }
      settled = true;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error || new Error("Unable to open note database."));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("Note database upgrade is blocked by another open tab."));
    };
  });
}

// Resolve only after the transaction commits, not merely when its request succeeds.
async function tx<T>(storeName: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      let transaction: IDBTransaction;
      let result: T;
      let request: IDBRequest<T>;
      let requestSucceeded = false;
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        reject(error instanceof Error ? error : new Error("Note database transaction failed."));
      };
      try {
        transaction = db.transaction(storeName, mode);
        request = run(transaction.objectStore(storeName));
      } catch (error) { fail(error); return; }
      request.onsuccess = () => { result = request.result; requestSucceeded = true; };
      request.onerror = () => fail(request.error || new Error("Note database request failed."));
      transaction.oncomplete = () => {
        if (settled) return;
        if (!requestSucceeded) { fail(new Error("Note database transaction completed without a result.")); return; }
        settled = true;
        resolve(result);
      };
      transaction.onabort = () => fail(transaction.error || new Error("Note database transaction aborted."));
      transaction.onerror = () => fail(transaction.error || new Error("Note database transaction failed."));
    });
  } finally { db.close(); }
}

const hasIdb = () => typeof indexedDB !== "undefined";
type FallbackData = { notes: Note[]; categories: NoteCategory[] };

function fallbackStorage(): Storage {
  try { return localStorage; }
  catch (error) { throw new Error("Browser storage is unavailable. Existing notes were left untouched.", { cause: error }); }
}
function readFallback(): FallbackData {
  return readNoteFallback(fallbackStorage(), FALLBACK_KEY) as FallbackData;
}
function writeFallback(data: FallbackData): void {
  writeNoteFallback(fallbackStorage(), FALLBACK_KEY, data);
}

export async function loadNotes(): Promise<Note[]> {
  if (!hasIdb()) return readFallback().notes.sort((a, b) => b.updatedAt - a.updatedAt);
  return (await tx<Note[]>("notes", "readonly", (s) => s.getAll() as IDBRequest<Note[]>)).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function saveNote(note: Note): Promise<void> {
  if (!hasIdb()) {
    const data = readFallback(); const index = data.notes.findIndex((item) => item.id === note.id);
    if (index >= 0) data.notes[index] = note; else data.notes.push(note);
    writeFallback(data); return;
  }
  await tx("notes", "readwrite", (s) => s.put(note));
}
export async function deleteNoteForever(id: string): Promise<void> {
  if (!hasIdb()) {
    const data = readFallback(); data.notes = data.notes.filter((note) => note.id !== id); writeFallback(data); return;
  }
  // Delete the note and all its attachments atomically. If any request or
  // the transaction fails, IndexedDB rolls back the complete deletion.
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        reject(error instanceof Error ? error : new Error("Note deletion transaction failed."));
      };
      let transaction: IDBTransaction;
      try {
        transaction = db.transaction(["attachments", "notes"], "readwrite");
        const attachments = transaction.objectStore("attachments");
        const request = attachments.index("noteId").getAll(id);
        request.onsuccess = () => {
          try {
            for (const attachment of request.result as NoteAttachment[]) attachments.delete(attachment.id);
            transaction.objectStore("notes").delete(id);
          } catch (error) {
            try { transaction.abort(); } catch { /* transaction may already be inactive */ }
            fail(error);
          }
        };
        request.onerror = () => fail(request.error || new Error("Unable to read note attachments for deletion."));
      } catch (error) { fail(error); return; }
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      transaction.onabort = () => fail(transaction.error || new Error("Note deletion transaction aborted."));
      transaction.onerror = () => fail(transaction.error || new Error("Note deletion transaction failed."));
    });
  } finally { db.close(); }
}
export async function loadCategories(): Promise<NoteCategory[]> {
  let categories = hasIdb()
    ? await tx<NoteCategory[]>("categories", "readonly", (s) => s.getAll() as IDBRequest<NoteCategory[]>)
    : readFallback().categories;
  if (!categories.length) {
    categories = DEFAULT_CATEGORIES.map((category) => ({ ...category }));
    for (const category of categories) await saveCategory(category);
  }
  return categories;
}
export async function saveCategory(category: NoteCategory): Promise<void> {
  if (!hasIdb()) {
    const data = readFallback(); const index = data.categories.findIndex((item) => item.id === category.id);
    if (index >= 0) data.categories[index] = category; else data.categories.push(category);
    writeFallback(data); return;
  }
  await tx("categories", "readwrite", (s) => s.put(category));
}
export async function deleteCategory(id: string): Promise<void> {
  if (!hasIdb()) { const data = readFallback(); data.categories = data.categories.filter((c) => c.id !== id); writeFallback(data); return; }
  await tx("categories", "readwrite", (s) => s.delete(id));
}
export async function loadAttachments(noteId: string): Promise<NoteAttachment[]> {
  if (!hasIdb()) return [];
  return tx<NoteAttachment[]>("attachments", "readonly", (s) => s.index("noteId").getAll(noteId) as IDBRequest<NoteAttachment[]>);
}
export async function loadAllAttachments(): Promise<NoteAttachment[]> {
  if (!hasIdb()) return [];
  return tx<NoteAttachment[]>("attachments", "readonly", (s) => s.getAll() as IDBRequest<NoteAttachment[]>);
}
export async function saveAttachment(attachment: NoteAttachment): Promise<void> {
  if (!hasIdb()) throw new Error("Attachments need IndexedDB, which this browser session does not provide.");
  await tx("attachments", "readwrite", (s) => s.put(attachment));
}
export async function importNoteBundle(notes: Note[], categories: NoteCategory[], attachments: NoteAttachment[]): Promise<void> {
  if (!hasIdb()) {
    if (attachments.length) throw new Error("ဒီ browser မှာ Attachment များကို Import မလုပ်နိုင်ပါ။ မည်သည့် Note/Category ကိုမျှ မပြောင်းထားပါ။");
    const data = readFallback();
    const nextNotes = [...data.notes];
    const nextCategories = [...data.categories];
    for (const note of notes) {
      const index = nextNotes.findIndex((item) => item.id === note.id);
      if (index >= 0) nextNotes[index] = note; else nextNotes.push(note);
    }
    for (const category of categories) {
      const index = nextCategories.findIndex((item) => item.id === category.id);
      if (index >= 0) nextCategories[index] = category; else nextCategories.push(category);
    }
    writeFallback({ notes: nextNotes, categories: nextCategories });
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        reject(error instanceof Error ? error : new Error("Note backup import transaction failed."));
      };
      let transaction: IDBTransaction | null = null;
      try {
        transaction = db.transaction(["notes", "categories", "attachments"], "readwrite");
        const noteStore = transaction.objectStore("notes");
        const categoryStore = transaction.objectStore("categories");
        const attachmentStore = transaction.objectStore("attachments");
        for (const note of notes) noteStore.put(note);
        for (const category of categories) categoryStore.put(category);
        for (const attachment of attachments) attachmentStore.put(attachment);
      } catch (error) {
        try { transaction?.abort(); } catch { /* transaction may not have started */ }
        fail(error);
        return;
      }
      const activeTransaction = transaction;
      if (!activeTransaction) return;
      activeTransaction.oncomplete = () => { if (!settled) { settled = true; resolve(); } };
      activeTransaction.onabort = () => fail(activeTransaction.error || new Error("Note backup import was rolled back."));
      activeTransaction.onerror = () => fail(activeTransaction.error || new Error("Note backup import transaction failed."));
    });
  } finally { db.close(); }
}

export async function deleteAttachment(id: string): Promise<void> {
  if (!hasIdb()) return;
  await tx("attachments", "readwrite", (s) => s.delete(id));
}
export function newNote(partial: Partial<Note> = {}): Note {
  const now = Date.now();
  return {
    id: crypto.randomUUID(), title: "", content: "", categoryId: "cat-quick", tags: [],
    color: null, pinned: false, favorite: false, archivedAt: null, trashedAt: null,
    reminderAt: null, journalDate: null, versions: [], createdAt: now, updatedAt: now, ...partial,
  };
}
