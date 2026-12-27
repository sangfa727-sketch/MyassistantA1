'use client';

// A1 Note workspace: offline-first notes with smart calculation,
// categories/tags, tasks, journal, attachments and optional A1 help.
// Manual writing never needs the network; AI actions send only the
// selected note (or matched excerpts for Ask) and only when tapped.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  NOTE_TEMPLATES,
  backlinksFor,
  evaluateNoteCalculations,
  extractHrBlock,
  extractLedgerBlock,
  extractTasks,
  formatNumber,
  ledgerToday,
  parseHr,
  parseLedger,
  noteTitleFromContent,
  readingMinutes,
  relatedNotes,
  reminderAtOffset,
  reminderPresets,
  searchNotes,
  summarizeHr,
  summarizeLedger,
  toggleTaskLine,
  wordCount,
} from "../lib/note-core.mjs";
import {
  deleteAttachment,
  deleteCategory,
  deleteNoteForever,
  importNoteBundle,
  loadAllAttachments,
  loadAttachments,
  loadCategories,
  loadNotes,
  newNote,
  saveAttachment,
  saveCategory,
  saveNote,
  type Note,
  type NoteAttachment,
  type NoteCategory,
} from "../lib/note-store";
import NoteBlockEditor from "./NoteBlockEditor";
import { createChatRequestBody } from "../lib/chat-request.mjs";
import { validateNoteBackupData } from "../lib/note-import-validation.mjs";

type View = "home" | "all" | "favorites" | "pinned" | "tasks" | "calendar" | "archive" | "trash";
type SaveState = "saved" | "saving" | "error";

const VIEWS: { id: View; icon: string; label: string; labelMy: string }[] = [
  { id: "home", icon: "⌂", label: "Home", labelMy: "ပင်မ" },
  { id: "all", icon: "🗒️", label: "All Notes", labelMy: "မှတ်စုအားလုံး" },
  { id: "pinned", icon: "📌", label: "Pinned", labelMy: "ပင်ထိုး" },
  { id: "favorites", icon: "⭐", label: "Favorites", labelMy: "အကြိုက်ဆုံး" },
  { id: "tasks", icon: "✓", label: "Tasks", labelMy: "လုပ်စရာ" },
  { id: "calendar", icon: "🗓️", label: "Calendar", labelMy: "ပြက္ခဒိန်" },
  { id: "archive", icon: "🗄️", label: "Archive", labelMy: "သိမ်းဆည်း" },
  { id: "trash", icon: "🗑️", label: "Trash", labelMy: "အမှိုက်" },
];

const NOTE_COLORS = ["#6575f5", "#22c55e", "#f59e0b", "#ec4899", "#14b8a6", "#ef4444", "#a855f7"];
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function todayKey(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fmtDate(ts: number) {
  return new Date(ts).toLocaleDateString("my-MM", { day: "numeric", month: "short", year: "numeric" });
}
function fmtDateTime(ts: number) {
  return new Date(ts).toLocaleString("my-MM", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export type NoteTopBarActions = { newNote: () => void; openSettings: () => void };

export default function NoteWorkspace({
  onRegisterActions,
}: {
  onRegisterActions?: (actions: NoteTopBarActions) => void;
}) {
  const [ready, setReady] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [categories, setCategories] = useState<NoteCategory[]>([]);
  const [view, setView] = useState<View>("home");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [sort, setSort] = useState<"updated" | "created" | "title">("updated");
  const [draft, setDraft] = useState<Note | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [focusMode, setFocusMode] = useState(false);
  const [quickText, setQuickText] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [attachments, setAttachments] = useState<NoteAttachment[]>([]);
  const [storageText, setStorageText] = useState("");
  const [online, setOnline] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<{ title: string; text: string; sources?: string[] } | null>(null);
  const [askText, setAskText] = useState("");
  const [listening, setListening] = useState(false);
  const [calCursor, setCalCursor] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [notice, setNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [tagsText, setTagsText] = useState("");
  const [modal, setModal] = useState<
    | { kind: "prompt"; title: string; value: string; resolve: (v: string | null) => void }
    | { kind: "confirm"; title: string; resolve: (v: boolean) => void }
    | null
  >(null);
  const askPrompt = (title: string, value = "") =>
    new Promise<string | null>((resolve) => setModal({ kind: "prompt", title, value, resolve }));
  const askConfirm = (title: string) =>
    new Promise<boolean>((resolve) => setModal({ kind: "confirm", title, resolve }));
  const insertTextRef = useRef<(text: string) => void>(() => {});
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef<Note | null>(null);
  draftRef.current = draft;
  // Top-bar actions are registered once; read the live filter via ref so a
  // new note created while a category is selected is saved into it.
  const categoryFilterRef = useRef<string | null>(null);
  categoryFilterRef.current = categoryFilter;

  useEffect(() => {
    (async () => {
      try {
        const [loadedNotes, loadedCategories] = await Promise.all([loadNotes(), loadCategories()]);
        setNotes(loadedNotes);
        setCategories(loadedCategories);
      } catch {
        setNotice("Note storage ကို ဖွင့်လို့မရပါ။ Browser storage permission ကို စစ်ပါ။");
      } finally {
        setReady(true);
      }
      setOnline(navigator.onLine);
      try {
        const est = await navigator.storage?.estimate?.();
        if (est?.usage != null) setStorageText(`${(est.usage / 1024 / 1024).toFixed(1)} MB အသုံးပြုထားသည်`);
      } catch { /* estimate is optional */ }
    })();
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Reminder notifications while the app is open (honest scope: no push server).
  useEffect(() => {
    const timer = setInterval(() => {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      const now = Date.now();
      for (const note of notes) {
        if (note.reminderAt && Math.abs(note.reminderAt - now) < 30000 && !note.trashedAt) {
          new Notification("A1 Note reminder", { body: note.title || noteTitleFromContent(note.content) });
        }
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [notes]);

  const categoryById = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c])), [categories]);
  const categoryNameById = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.id, `${c.name} ${c.nameMy || ""}`])),
    [categories]
  );
  const activeNotes = useMemo(() => notes.filter((n) => !n.trashedAt && !n.archivedAt), [notes]);
  const allTags = useMemo(() => [...new Set(activeNotes.flatMap((n) => n.tags))].sort(), [activeNotes]);

  const visibleNotes = useMemo(() => {
    let pool = notes;
    if (view === "trash") pool = pool.filter((n) => n.trashedAt);
    else if (view === "archive") pool = pool.filter((n) => n.archivedAt && !n.trashedAt);
    else pool = pool.filter((n) => !n.trashedAt && !n.archivedAt);
    if (view === "favorites") pool = pool.filter((n) => n.favorite);
    if (view === "pinned") pool = pool.filter((n) => n.pinned);
    if (categoryFilter) {
      const childIds = categories.filter((c) => c.parentId === categoryFilter).map((c) => c.id);
      pool = pool.filter((n) => n.categoryId === categoryFilter || (n.categoryId && childIds.includes(n.categoryId)));
    }
    if (tagFilter) pool = pool.filter((n) => n.tags.includes(tagFilter));
    const searched = searchNotes(pool, query, categoryNameById);
    const list = searched.map((r) => ({ ...r }));
    if (!query.trim()) {
      list.sort((a, b) =>
        sort === "title"
          ? (a.note.title || "").localeCompare(b.note.title || "")
          : sort === "created"
            ? b.note.createdAt - a.note.createdAt
            : Number(b.note.pinned) - Number(a.note.pinned) || b.note.updatedAt - a.note.updatedAt
      );
    }
    return list;
  }, [notes, view, categoryFilter, tagFilter, query, sort, categories, categoryNameById]);

  const openTasks = useMemo(
    () =>
      activeNotes.flatMap((note) =>
        extractTasks(note.content)
          .filter((t) => !t.done)
          .map((t) => ({ note, ...t }))
      ),
    [activeNotes]
  );
  const upcomingReminders = useMemo(
    () =>
      activeNotes
        .filter((n) => n.reminderAt && n.reminderAt > Date.now() - 86400000)
        .sort((a, b) => (a.reminderAt || 0) - (b.reminderAt || 0))
        .slice(0, 5),
    [activeNotes]
  );

  async function persist(note: Note): Promise<boolean> {
    setSaveState("saving");
    try {
      await saveNote(note);
      setNotes((cur) => {
        const i = cur.findIndex((n) => n.id === note.id);
        if (i < 0) return [note, ...cur];
        const next = [...cur];
        next[i] = note;
        return next;
      });
      setSaveState("saved");
      return true;
    } catch (error) {
      setSaveState("error");
      setNotice(error instanceof Error ? `Note မသိမ်းနိုင်ပါ: ${error.message}` : "Note မသိမ်းနိုင်ပါ။ Browser storage ကို စစ်ဆေးပါ။");
      return false;
    }
  }

  function updateDraft(patch: Partial<Note>) {
    setDraft((cur) => {
      if (!cur) return cur;
      const next = { ...cur, ...patch, updatedAt: Date.now() };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        const latest = draftRef.current;
        if (!latest || latest.id !== next.id) return;
        const lastVersion = latest.versions[latest.versions.length - 1];
        const shouldSnapshot =
          (patch.content !== undefined || patch.title !== undefined) &&
          (!lastVersion || Date.now() - lastVersion.at > 90000) &&
          (lastVersion?.content !== latest.content || lastVersion?.title !== latest.title) &&
          (latest.content.trim() || latest.title.trim());
        const toSave = shouldSnapshot
          ? { ...latest, versions: [...latest.versions, { at: Date.now(), title: latest.title, content: latest.content }].slice(-20) }
          : latest;
        if (shouldSnapshot) setDraft(toSave);
        void persist(toSave);
      }, 450);
      return next;
    });
  }

  async function createNote(partial: Partial<Note> = {}, open = true) {
    if (open && draftRef.current) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (!(await persist(draftRef.current))) return null;
    }
    const note = newNote(
      partial.categoryId === undefined && categoryFilterRef.current
        ? { ...partial, categoryId: categoryFilterRef.current }
        : partial
    );
    if (!(await persist(note))) return null;
    if (open) {
      setTagsText(note.tags.join(", "));
      setDraft(note);
      setAttachments([]);
    }
    return note;
  }

  async function openNote(note: Note) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (draftRef.current && draftRef.current.id !== note.id && !(await persist(draftRef.current))) return;
    setTagsText(note.tags.join(", "));
    setDraft(note);
    setAiResult(null);
    try {
      setAttachments(await loadAttachments(note.id));
    } catch (error) {
      setAttachments([]);
      setNotice(error instanceof Error ? `Attachments မဖတ်နိုင်ပါ: ${error.message}` : "Attachments မဖတ်နိုင်ပါ။");
    }
  }

  async function closeEditor() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const current = draftRef.current;
    if (current) {
      if (!current.title.trim() && !current.content.trim() && attachments.length === 0) {
        try {
          await deleteNoteForever(current.id);
          setNotes((cur) => cur.filter((n) => n.id !== current.id));
        } catch (error) {
          setNotice(error instanceof Error ? `အလွတ် Note ကို ဖျက်မရပါ: ${error.message}` : "အလွတ် Note ကို ဖျက်မရပါ။");
          return;
        }
      } else if (!(await persist(current))) {
        return;
      }
    }
    setDraft(null);
    setAiResult(null);
    setFocusMode(false);
  }

  async function patchNote(note: Note, patch: Partial<Note>): Promise<boolean> {
    const next = { ...note, ...patch, updatedAt: Date.now() };
    if (!(await persist(next))) return false;
    if (draftRef.current?.id === note.id) setDraft(next);
    return true;
  }

  async function trashNote(note: Note) {
    if (!(await patchNote(note, { trashedAt: Date.now() }))) return;
    if (draftRef.current?.id === note.id) setDraft(null);
    setNotice("Trash ထဲ ရွှေ့လိုက်ပါပြီ။ ပြန်ယူလို့ရပါတယ်။");
  }

  function duplicateNote(note: Note) {
    void createNote({
      title: `${note.title || noteTitleFromContent(note.content)} (copy)`,
      content: note.content,
      categoryId: note.categoryId,
      tags: [...note.tags],
      color: note.color,
    });
  }

  // ---- Attachments ----
  async function addFiles(files: FileList | File[]) {
    if (!draft) return;
    for (const file of [...files]) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setNotice(`"${file.name}" က 10 MB ထက် ကြီးနေလို့ မထည့်နိုင်ပါ။`);
        continue;
      }
      const attachment: NoteAttachment = {
        id: crypto.randomUUID(),
        noteId: draft.id,
        name: file.name,
        type: file.type || "application/octet-stream",
        size: file.size,
        createdAt: Date.now(),
        blob: file,
      };
      try {
        await saveAttachment(attachment);
        setAttachments((cur) => [...cur, attachment]);
      } catch (error) {
        setNotice(error instanceof Error ? `Attachment သိမ်းမရပါ: ${error.message}` : "Attachment သိမ်းမရပါ။ Browser storage ကို စစ်ပါ။");
      }
    }
  }

  // ---- A1 AI help (only on tap; manual notes stay offline) ----
  async function callA1(prompt: string): Promise<string> {
    const apiBase = (process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/$/, "");
    let response: Response;
    try {
      response = await fetch(`${apiBase}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createChatRequestBody(prompt)),
      });
    } catch {
      throw new Error("A1 AI နဲ့ ချိတ်လို့မရပါ (offline ဖြစ်နိုင်ပါတယ်)။ Note ကို manual ဆက်ရေးလို့ရပါတယ်။");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.reply) {
      throw new Error(data?.error || "A1 AI backend မချိတ်ရသေးပါ။ Note ကို manual / offline ဆက်သုံးလို့ရပါတယ်။");
    }
    return String(data.reply);
  }

  async function aiAction(kind: "summarize" | "improve" | "expand" | "translate" | "tasks" | "ideas" | "ledger" | "hr") {
    if (!draft || aiBusy) return;
    const text = draft.content.trim();
    if (!text) {
      setNotice("အရင် note ထဲမှာ စာနည်းနည်း ရေးပါ။");
      return;
    }
    const instructions: Record<typeof kind, string> = {
      summarize: "အောက်ပါ note ကို မြန်မာလို အတိုချုံး အဓိကအချက်များ bullet နဲ့ ရေးပေးပါ။",
      improve: "အောက်ပါ note ကို အဓိပ္ပာယ်မပြောင်းဘဲ ပိုရှင်းလင်း သပ်ရပ်အောင် ပြင်ရေးပေးပါ။ ပြင်ထားတဲ့စာပဲ ပေးပါ။",
      expand: "အောက်ပါ note ကို အကြောင်းအရာ ဆက်စပ်ပြီး အသေးစိတ် ချဲ့ရေးပေးပါ။",
      translate: "အောက်ပါ note ကို မြန်မာဖြစ်ရင် English၊ English ဖြစ်ရင် မြန်မာ ဘာသာပြန်ပေးပါ။ ဘာသာပြန်စာပဲ ပေးပါ။",
      tasks: "အောက်ပါ note ထဲက လုပ်စရာများကို '- [ ] task' ပုံစံ checklist အဖြစ်သာ ထုတ်ပေးပါ။",
      ideas: "အောက်ပါ note အကြောင်းအရာနဲ့ ပတ်သက်ပြီး အကြံဉာဏ်အသစ် ၅ ခု မြန်မာလို ပေးပါ။",
      ledger: `အောက်ပါ note ထဲက ငွေကြေးစာရင်းများကို accounting ledger အဖြစ် ထုတ်ပေးပါ။ ရှင်းပြစာ လုံးဝမရေးဘဲ အောက်ပါ format အတိအကျသာ ပြန်ပေးပါ:
\`\`\`ledger
@opening|0
YYYY-MM-DD|type|အကြောင်းအရာ|amount
\`\`\`
type က income (ဝင်ငွေ), out (ထွက်ငွေ), purchase (အဝယ်), sale (အရောင်း), expense (အသုံးစရိတ်) ထဲက တစ်ခုသာ ဖြစ်ရမယ်။ ရက်စွဲ မပါရင် ဒီနေ့ ${ledgerToday()} သုံးပါ။ amount က ကိန်းဂဏန်းသက်သက် (comma မပါ)။ note ထဲမှာ မပါတဲ့ စာရင်းကို မတီထွင်ပါနဲ့။ ရှိပြီးသား ledger block ကို ပြန်မထည့်ပါနဲ့။`,
      hr: `အောက်ပါ note ထဲက ဝန်ထမ်း အလုပ်ချိန်/လစာ အချက်အလက်များကို HR table အဖြစ် ထုတ်ပေးပါ။ ရှင်းပြစာ လုံးဝမရေးဘဲ အောက်ပါ format အတိအကျသာ ပြန်ပေးပါ:
\`\`\`hr
@standard|8
@otrate|1.5
@workdays|26
@salary|အမည်|daily|20000
YYYY-MM-DD|အမည်|09:00|17:00|30|
\`\`\`
@salary mode က monthly (လစာ တစ်လ), daily (နေ့စာ တစ်ရက် လုပ်အားခ), hourly (နာရီကြေး တစ်နာရီ) ထဲက တစ်ခုသာ။ entry က ရက်စွဲ|အမည်|အလုပ်ဝင် HH:MM|အလုပ်ထွက် HH:MM|နားချိန် မိနစ်|မှတ်ချက်။ ပျက်ကွက်ရက်ဆိုရင် ရက်စွဲ|အမည်||||မှတ်ချက်|absent လို့ ရေးပါ။ ရက်စွဲ မပါရင် ဒီနေ့ ${ledgerToday()} သုံးပါ။ note ထဲမှာ မပါတာကို မတီထွင်ပါနဲ့။`,
    };
    const titles: Record<typeof kind, string> = {
      summarize: "A1 အတိုချုံး", improve: "A1 ပြင်ရေးထားသည်", expand: "A1 ချဲ့ရေးထားသည်",
      translate: "A1 ဘာသာပြန်", tasks: "A1 ထုတ်ပေးသော Tasks", ideas: "A1 အကြံဉာဏ်များ",
      ledger: "A1 စာရင်းဇယား", hr: "A1 ဝန်ထမ်းစာရင်း",
    };
    setAiBusy(true);
    setAiResult(null);
    try {
      const reply = await callA1(`${instructions[kind]}\n\n--- NOTE: ${draft.title || "Untitled"} ---\n${text.slice(0, 6000)}`);
      if (kind === "ledger" || kind === "hr") {
        // Validate before touching the note: only a well-formed table
        // block lands in the sheet, never raw AI prose or symbols.
        const block = kind === "ledger" ? extractLedgerBlock(reply) : extractHrBlock(reply);
        if (!block) {
          setNotice(kind === "ledger"
            ? "A1 က စာရင်းဇယား ပုံစံမှန်အောင် မထုတ်နိုင်ပါ။ Note ထဲမှာ ပမာဏနဲ့ အကြောင်းအရာ ပိုရှင်းအောင် ရေးပြီး ပြန်စမ်းပါ။"
            : "A1 က ဝန်ထမ်းစာရင်း ပုံစံမှန်အောင် မထုတ်နိုင်ပါ။ အမည်၊ ဝင်ချိန်၊ ထွက်ချိန် ပိုရှင်းအောင် ရေးပြီး ပြန်စမ်းပါ။");
          return;
        }
        updateDraft({ content: `${draft.content.replace(/\s+$/, "")}\n\n\`\`\`${kind}\n${block}\n\`\`\`\n` });
        setNotice(kind === "ledger" ? "🧾 စာရင်းဇယားကို note ထဲ ထည့်ပြီးပါပြီ။" : "👥 ဝန်ထမ်းစာရင်းကို note ထဲ ထည့်ပြီးပါပြီ။");
        return;
      }
      setAiResult({ title: titles[kind], text: reply });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "A1 AI အကူအညီ မရပါ။");
    } finally {
      setAiBusy(false);
    }
  }

  async function askMyNotes() {
    const question = askText.trim();
    if (!question || aiBusy) return;
    const matches = searchNotes(activeNotes, question, categoryNameById).slice(0, 5);
    if (!matches.length) {
      setAiResult({ title: "Ask My Notes", text: "ဒီမေးခွန်းနဲ့ ကိုက်ညီတဲ့ note မတွေ့ပါ။ စကားလုံး ပြောင်းပြီး ရှာကြည့်ပါ။", sources: [] });
      return;
    }
    setAiBusy(true);
    try {
      const excerpts = matches
        .map((m, i) => `[${i + 1}] ${m.note.title || noteTitleFromContent(m.note.content)}\n${m.note.content.slice(0, 1500)}`)
        .join("\n\n");
      const reply = await callA1(
        `အောက်ပါ ကျွန်တော့် note အပိုင်းအစများကိုသာ အခြေခံပြီး မြန်မာလို ဖြေပါ။ Note ထဲမှာ မပါတာကို မတီထွင်ပါနဲ့။ အဖြေတိုင်းမှာ [1] စတဲ့ source နံပါတ် ထည့်ပါ။ မတွေ့ရင် မတွေ့ကြောင်း ပြောပါ။\n\nမေးခွန်း: ${question}\n\n${excerpts}`
      );
      setAiResult({
        title: "Ask My Notes",
        text: reply,
        sources: matches.map((m) => m.note.title || noteTitleFromContent(m.note.content)),
      });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "A1 AI အကူအညီ မရပါ။");
    } finally {
      setAiBusy(false);
    }
  }

  function startDictation() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setNotice("ဒီ browser မှာ voice dictation မထောက်ပံ့သေးပါ။");
      return;
    }
    if (listening) return;
    const r = new SR();
    r.lang = "my-MM";
    r.interimResults = false;
    r.onstart = () => setListening(true);
    r.onresult = (e: any) => {
      let text = "";
      for (let i = e.resultIndex; i < e.results.length; i++) text += e.results[i][0].transcript;
      if (text) insertTextRef.current(text);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    r.start();
  }

  // ---- Categories ----
  async function addCategory(parentId: string | null = null) {
    const name = await askPrompt(parentId ? "Sub-category အမည်ရေးပါ" : "Category အသစ် အမည်ရေးပါ");
    if (!name?.trim()) return;
    const category: NoteCategory = {
      id: crypto.randomUUID(),
      name: name.trim().slice(0, 60),
      icon: "📁",
      color: NOTE_COLORS[categories.length % NOTE_COLORS.length],
      parentId,
    };
    try {
      await saveCategory(category);
      setCategories((cur) => [...cur, category]);
    } catch (error) {
      setNotice(error instanceof Error ? `Category ထည့်မရပါ: ${error.message}` : "Category ထည့်မရပါ။");
    }
  }
  async function renameCategory(category: NoteCategory) {
    const name = await askPrompt("Category အမည်အသစ်", category.name);
    if (!name?.trim()) return;
    const next = { ...category, name: name.trim().slice(0, 60), nameMy: undefined };
    try {
      await saveCategory(next);
      setCategories((cur) => cur.map((c) => (c.id === next.id ? next : c)));
    } catch (error) {
      setNotice(error instanceof Error ? `Category အမည်ပြောင်းမရပါ: ${error.message}` : "Category အမည်ပြောင်းမရပါ။");
    }
  }
  async function removeCategory(category: NoteCategory) {
    if (!(await askConfirm(`"${category.name}" category ကို ဖျက်မလား? Note တွေက Quick Notes ထဲ ရွှေ့သွားပါမယ်။`))) return;
    try {
      for (const note of notes.filter((n) => n.categoryId === category.id)) {
        if (!(await persist({ ...note, categoryId: "cat-quick", updatedAt: Date.now() }))) return;
      }
      for (const child of categories.filter((c) => c.parentId === category.id)) {
        const next = { ...child, parentId: null };
        await saveCategory(next);
        setCategories((cur) => cur.map((c) => (c.id === next.id ? next : c)));
      }
      await deleteCategory(category.id);
      setCategories((cur) => cur.filter((c) => c.id !== category.id));
      if (categoryFilter === category.id) setCategoryFilter(null);
    } catch (error) {
      setNotice(error instanceof Error ? `Category ဖျက်ရာတွင် မအောင်မြင်ပါ: ${error.message}။ ပြောင်းလဲပြီးသား Note/Category များကို ပြန်စစ်ပါ။` : "Category ဖျက်ရာတွင် မအောင်မြင်ပါ။ ပြောင်းလဲပြီးသား မှတ်တမ်းများကို ပြန်စစ်ပါ။");
    }
  }

  // ---- Export / import ----
  function exportNote(note: Note, format: "md" | "txt" | "html") {
    const title = note.title || noteTitleFromContent(note.content);
    const safe = title.replace(/[^\p{L}\p{N} -]/gu, "").trim().slice(0, 60) || "note";
    if (format === "html") {
      const body = escapeHtml(note.content).replace(/\n/g, "<br>");
      download(`${safe}.html`, new Blob([`<!doctype html><html lang="my"><meta charset="utf-8"><title>${escapeHtml(title)}</title><body style="font-family:system-ui;max-width:720px;margin:40px auto;padding:0 16px;line-height:1.7"><h1>${escapeHtml(title)}</h1><p>${body}</p></body></html>`], { type: "text/html" }));
    } else {
      const text = format === "md" ? `# ${title}\n\n${note.content}\n` : `${title}\n\n${note.content}\n`;
      download(`${safe}.${format}`, new Blob([text], { type: "text/plain;charset=utf-8" }));
    }
  }

  async function exportBackup() {
    let allAttachments: NoteAttachment[];
    try { allAttachments = await loadAllAttachments(); }
    catch (error) {
      setNotice(error instanceof Error ? `Backup မထုတ်နိုင်ပါ: Attachment များကို မဖတ်နိုင်ပါ။ ${error.message}` : "Backup မထုတ်နိုင်ပါ။");
      return;
    }
    type EncodedAttachment = { id: string; noteId: string; name: string; type: string; size: number; createdAt: number; dataUrl: string };
    let encoded: EncodedAttachment[];
    try {
      encoded = await Promise.all(
        allAttachments.map(
          (a) =>
            new Promise<EncodedAttachment>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result !== "string") {
                  reject(new Error(`Attachment "${a.name}" ကို Backup အတွက် ဖတ်မရပါ။`));
                  return;
                }
                resolve({ id: a.id, noteId: a.noteId, name: a.name, type: a.type, size: a.size, createdAt: a.createdAt, dataUrl: reader.result });
              };
              reader.onerror = () => reject(reader.error || new Error(`Attachment "${a.name}" ကို ဖတ်မရပါ။`));
              reader.onabort = () => reject(new Error(`Attachment "${a.name}" ဖတ်ခြင်း ရပ်တန့်သွားသည်။`));
              reader.readAsDataURL(a.blob);
            })
        )
      );
    } catch (error) {
      setNotice(error instanceof Error ? `Backup မပြည့်စုံနိုင်ပါ: ${error.message}` : "Backup မပြည့်စုံနိုင်ပါ။");
      return;
    }
    const backup = { app: "MyAssistantA1", kind: "a1-note-backup", version: 1, exportedAt: new Date().toISOString(), notes, categories, attachments: encoded };
    download(`a1-notes-backup-${todayKey()}.json`, new Blob([JSON.stringify(backup)], { type: "application/json" }));
    setNotice("Backup file ထုတ်ပြီးပါပြီ။ ဒီ file ကို လုံခြုံတဲ့နေရာမှာ သိမ်းပါ။");
  }

  async function importFiles(files: FileList) {
    for (const file of [...files]) {
      try {
        if (file.name.toLowerCase().endsWith(".json")) {
          const data = JSON.parse(await file.text());
          const { categories: backupCategories, attachments: backupAttachments } = validateNoteBackupData(data);
          const idMap = new Map<string, string>();
          const categoryIdMap = new Map<string, string>();
          const importedCategories: NoteCategory[] = [];
          const seenCategoryIds = new Set<string>();
          for (const raw of backupCategories) {
            if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string" || seenCategoryIds.has(raw.id)) throw new Error("Backup category record မမှန်ပါ သို့မဟုတ် ID ထပ်နေပါသည်။");
            seenCategoryIds.add(raw.id);
            const id = categories.some((item) => item.id === raw.id) ? crypto.randomUUID() : raw.id;
            categoryIdMap.set(raw.id, id);
            importedCategories.push({
              id,
              name: raw.name,
              nameMy: typeof raw.nameMy === "string" ? raw.nameMy : undefined,
              icon: typeof raw.icon === "string" ? raw.icon : "📁",
              color: typeof raw.color === "string" ? raw.color : "#6575f5",
              parentId: typeof raw.parentId === "string" ? raw.parentId : null,
            });
          }
          // Preserve category hierarchy when imported IDs are remapped.
          const existingCategoryIds = new Set(categories.map((item) => item.id));
          for (let index = 0; index < importedCategories.length; index++) {
            const category = importedCategories[index];
            importedCategories[index] = {
              ...category,
              parentId: category.parentId
                ? categoryIdMap.get(category.parentId) || (existingCategoryIds.has(category.parentId) ? category.parentId : null)
                : null,
            };
          }
          const validCategoryIds = new Set([...existingCategoryIds, ...importedCategories.map((item) => item.id)]);
          const importedNotes: Note[] = [];
          const seenNoteIds = new Set<string>();
          for (const raw of data.notes as Note[]) {
            if (!raw || typeof raw.id !== "string" || typeof raw.title !== "string" || typeof raw.content !== "string" || seenNoteIds.has(raw.id)) throw new Error("Backup note record မမှန်ပါ သို့မဟုတ် ID ထပ်နေပါသည်။");
            seenNoteIds.add(raw.id);
            const id = notes.some((item) => item.id === raw.id) ? crypto.randomUUID() : raw.id;
            idMap.set(raw.id, id);
            importedNotes.push({
              ...newNote(),
              ...raw,
              id,
              categoryId: raw.categoryId
                ? (categoryIdMap.get(raw.categoryId) || (validCategoryIds.has(raw.categoryId) ? raw.categoryId : null))
                : null,
            });
          }
          const importedAttachments: NoteAttachment[] = [];
          for (const raw of backupAttachments) {
            if (!raw || typeof raw.dataUrl !== "string" || !raw.dataUrl.startsWith("data:") || raw.dataUrl.length > 14 * 1024 * 1024 || typeof raw.noteId !== "string" || typeof raw.name !== "string") throw new Error("Backup attachment record မမှန်ပါ သို့မဟုတ် Data URL အရွယ်အစား မသင့်တော်ပါ။");
            const mappedNoteId = idMap.get(raw.noteId);
            if (!mappedNoteId) throw new Error(`Attachment "${raw.name}" သည် Import လုပ်မည့် Note မရှိပါ။`);
            const response = await fetch(raw.dataUrl);
            if (!response.ok) throw new Error(`Attachment "${raw.name}" ကို ဖတ်မရပါ။`);
            const blob = await response.blob();
            if (blob.size > MAX_ATTACHMENT_BYTES) throw new Error(`Attachment "${raw.name}" သည် 10 MB ထက်ကြီးနေပါသည်။`);
            importedAttachments.push({
              id: crypto.randomUUID(), noteId: mappedNoteId, name: raw.name,
              type: typeof raw.type === "string" ? raw.type : blob.type || "application/octet-stream",
              size: blob.size, createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(), blob,
            });
          }
          await importNoteBundle(importedNotes, importedCategories, importedAttachments);
          setNotes(await loadNotes());
          setCategories(await loadCategories());
          setNotice("Backup ကို ပြန်ထည့်ပြီးပါပြီ။");
        } else {
          const text = await file.text();
          const imported = await createNote({ title: file.name.replace(/\.(md|txt)$/i, ""), content: text }, false);
          if (!imported) throw new Error("Note ကို storage ထဲ မသိမ်းနိုင်ပါ။");
          setNotice(`"${file.name}" ကို note အဖြစ် ထည့်ပြီးပါပြီ။`);
        }
      } catch (e) {
        setNotice(e instanceof Error ? `Import မအောင်မြင်ပါ: ${e.message}` : "Import မအောင်မြင်ပါ။");
      }
    }
    setNotes(await loadNotes().catch(() => notes));
  }

  // ---- Calendar / journal ----
  async function openDailyJournal(dateKey: string) {
    const existing = notes.find((n) => n.journalDate === dateKey && !n.trashedAt);
    if (existing) {
      await openNote(existing);
      return;
    }
    const template = NOTE_TEMPLATES.find((t) => t.id === "daily");
    await createNote({
      title: `📔 ${dateKey}`,
      content: template?.content || "",
      categoryId: "cat-journal",
      journalDate: dateKey,
      tags: ["journal"],
    });
  }

  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (draftRef.current) void saveNote(draftRef.current).catch(() => {
      // Unmount cannot display a notice; the editor reports failures during normal saves.
    });
  }, []);

  useEffect(() => {
    onRegisterActions?.({
      newNote: () => void createNote(),
      openSettings: () => setSettingsOpen(true),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftRelated = draft ? relatedNotes(draft, notes) : [];
  const draftBacklinks = draft ? backlinksFor(draft, notes) : [];

  if (!ready) return <section className="note-page"><div className="empty-card">Note ဖွင့်နေပါတယ်…</div></section>;

  return (
    <section className="note-page">
      {notice && (
        <div className="note-notice" role="status">
          <span>{notice}</span>
          <button onClick={() => setNotice("")} aria-label="Dismiss">×</button>
        </div>
      )}

      <nav className="note-view-chips" aria-label="Note views">
        {VIEWS.map((v) => (
          <button key={v.id} className={view === v.id ? "active" : ""} onClick={() => { setView(v.id); setSelectMode(false); setSelectedIds(new Set()); }}>
            {v.icon} {v.label}
          </button>
        ))}
      </nav>

      <div className="note-search-row">
        <label className="note-search">
          <span>🔎</span>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Note ရှာပါ — title, စာ, tag, category…" aria-label="Search notes" />
          {query && <button onClick={() => setQuery("")} aria-label="Clear search">×</button>}
        </label>
        <NoteSelect
          ariaLabel="Sort notes"
          value={sort}
          onChange={(v) => setSort(v as typeof sort)}
          options={[
            { value: "updated", label: "Recent" },
            { value: "created", label: "Newest" },
            { value: "title", label: "Title A–Z" },
          ]}
        />
      </div>

      <div className="note-category-filter">
        <span>Category</span>
        <NoteSelect
          ariaLabel="Category filter"
          value={categoryFilter || "all"}
          onChange={(v) => setCategoryFilter(v === "all" ? null : v)}
          options={[
            { value: "all", label: `🗒️ မှတ်စုအားလုံး (${activeNotes.length})` },
            ...categories
              .filter((c) => !c.parentId)
              .flatMap((c) => {
                const childIds = categories.filter((sub) => sub.parentId === c.id).map((sub) => sub.id);
                const count = activeNotes.filter((n) => n.categoryId === c.id || (n.categoryId && childIds.includes(n.categoryId))).length;
                return [
                  { value: c.id, label: `${c.icon} ${c.nameMy || c.name} (${count})` },
                  ...categories
                    .filter((sub) => sub.parentId === c.id)
                    .map((sub) => ({
                      value: sub.id,
                      label: `↳ ${sub.icon} ${sub.nameMy || sub.name} (${activeNotes.filter((n) => n.categoryId === sub.id).length})`,
                    })),
                ];
              }),
          ]}
        />
        <button className="note-category-add" onClick={() => void addCategory()} aria-label="Category အသစ်ထည့်မယ်">＋</button>
      </div>

      {allTags.length > 0 && (
        <div className="note-tag-row" aria-label="Tags">
          {allTags.map((tag) => (
            <button key={tag} className={tagFilter === tag ? "active" : ""} onClick={() => setTagFilter(tagFilter === tag ? null : tag)}>#{tag}</button>
          ))}
        </div>
      )}

      {view === "home" && !query && !categoryFilter && !tagFilter && (
        <>
          <div className="note-quick-capture">
            <input
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && quickText.trim()) {
                  void createNote({ content: quickText.trim() }, false);
                  setQuickText("");
                  setNotice("Quick note သိမ်းပြီးပါပြီ ⚡");
                }
              }}
              placeholder="⚡ အမြန်မှတ်ရန် — ရေးပြီး Enter နှိပ်ပါ (12-5= လိုလည်း တွက်ပေးပါတယ်)"
              aria-label="Quick capture"
            />
            <button
              onClick={() => {
                if (!quickText.trim()) return;
                void createNote({ content: quickText.trim() }, false);
                setQuickText("");
              }}
            >သိမ်း</button>
          </div>

          <div className="note-dashboard">
            <button className="note-stat" onClick={() => void openDailyJournal(todayKey())}>
              <b>📔</b><strong>ဒီနေ့ Journal</strong><span>{fmtDate(Date.now())}</span>
            </button>
            <button className="note-stat" onClick={() => setView("tasks")}>
              <b>✓</b><strong>{openTasks.length} လုပ်စရာ</strong><span>မပြီးသေးသော tasks</span>
            </button>
            <button className="note-stat" onClick={() => setView("pinned")}>
              <b>📌</b><strong>{activeNotes.filter((n) => n.pinned).length} Pinned</strong><span>အရေးကြီး notes</span>
            </button>
            <div className="note-stat">
              <b>⏰</b><strong>{upcomingReminders.length} Reminder</strong>
              <span>{upcomingReminders[0] ? fmtDateTime(upcomingReminders[0].reminderAt || 0) : "မရှိသေးပါ"}</span>
            </div>
          </div>

          <div className="section-heading"><h2>Templates</h2><span>အသင့်သုံး ပုံစံများ</span></div>
          <div className="note-template-row">
            {NOTE_TEMPLATES.filter((t) => t.id !== "blank").map((t) => (
              <button key={t.id} onClick={() => void createNote({ title: t.title, content: t.content })}>
                <b>{t.icon}</b><span>{t.nameMy}</span>
              </button>
            ))}
          </div>

          <div className="note-ask-card">
            <strong>✦ A1 ကို ကိုယ့် Notes အကြောင်း မေးပါ</strong>
            <p>A1 က သင့် note တွေထဲက ကိုက်ညီတဲ့ အပိုင်းကိုသာ ဖတ်ပြီး source နဲ့ ဖြေပါမယ်။ မေးခွန်းပို့မှသာ အဲဒီအပိုင်းတွေ AI ဆီ ရောက်ပါမယ်။</p>
            <div>
              <input value={askText} onChange={(e) => setAskText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void askMyNotes()} placeholder="ဥပမာ — စီးပွားရေး အစီအစဉ် အဓိက ဆုံးဖြတ်ချက်တွေ ဘာတွေလဲ?" aria-label="Ask my notes" />
              <button onClick={() => void askMyNotes()} disabled={aiBusy}>{aiBusy ? "…" : "မေး"}</button>
            </div>
            {aiResult && !draft && (
              <div className="note-ai-result">
                <strong>{aiResult.title}</strong>
                <p>{aiResult.text}</p>
                {aiResult.sources && aiResult.sources.length > 0 && <small>Sources: {aiResult.sources.map((s, i) => `[${i + 1}] ${s}`).join(" • ")}</small>}
              </div>
            )}
          </div>
        </>
      )}

      {view === "tasks" && (
        <div className="note-task-list">
          {openTasks.length ? openTasks.map((t) => (
            <div key={`${t.note.id}-${t.line}`} className="note-task-row">
              <button
                aria-label="Mark task complete"
                onClick={() => void patchNote(t.note, { content: toggleTaskLine(t.note.content, t.line) })}
              >○</button>
              <div><strong>{t.title}</strong><small>{t.note.title || noteTitleFromContent(t.note.content)}</small></div>
              <button className="note-open-link" onClick={() => void openNote(t.note)}>ဖွင့်</button>
            </div>
          )) : <div className="empty-card">မပြီးသေးတဲ့ task မရှိပါ။ Note ထဲမှာ "- [ ] လုပ်စရာ" လို့ ရေးရင် ဒီမှာ ပေါ်လာပါမယ်။</div>}
        </div>
      )}

      {view === "calendar" && (
        <CalendarView
          notes={activeNotes}
          cursor={calCursor}
          onCursor={setCalCursor}
          onDay={(key) => void openDailyJournal(key)}
          onOpen={(note) => void openNote(note)}
        />
      )}

      {view !== "tasks" && view !== "calendar" && (
        <>
          <div className="note-list-head">
            <h2>{view === "home" ? "Recent Notes" : VIEWS.find((v) => v.id === view)?.labelMy} <span>{visibleNotes.length}</span></h2>
            <div>
              <button onClick={() => { setSelectMode((v) => !v); setSelectedIds(new Set()); }}>{selectMode ? "Done" : "Select"}</button>
              <button onClick={() => importRef.current?.click()}>Import</button>
              <button onClick={() => void exportBackup()}>Backup</button>
            </div>
          </div>

          {selectMode && selectedIds.size > 0 && (
            <div className="note-bulk-bar">
              <span>{selectedIds.size} ရွေးထားသည်</span>
              <button onClick={() => void Promise.all(notes.filter((n) => selectedIds.has(n.id)).map((n) => patchNote(n, { archivedAt: Date.now() })))}>Archive</button>
              <button onClick={() => void Promise.all(notes.filter((n) => selectedIds.has(n.id)).map((n) => patchNote(n, { trashedAt: Date.now() })))}>Trash</button>
              <NoteSelect
                ariaLabel="Move selected to category"
                value=""
                placeholder="Move to…"
                onChange={(v) => {
                  if (!v) return;
                  void Promise.all(notes.filter((n) => selectedIds.has(n.id)).map((n) => patchNote(n, { categoryId: v })));
                }}
                options={categories.map((c) => ({ value: c.id, label: `${c.icon} ${c.nameMy || c.name}` }))}
              />
            </div>
          )}

          <div className="note-list">
            {visibleNotes.length ? visibleNotes.map(({ note, snippet }) => {
              const category = note.categoryId ? categoryById[note.categoryId] : null;
              const calcs = evaluateNoteCalculations(note.content);
              const tasks = extractTasks(note.content);
              const ledgerMatch = note.content.match(/```ledger\n([\s\S]*?)\n```/);
              const hrMatch = note.content.match(/```hr\n([\s\S]*?)\n```/);
              const tablePreview = [
                ledgerMatch
                  ? (() => {
                      const parsed = parseLedger(ledgerMatch[1]);
                      const summary = summarizeLedger(parsed.openingBalance, parsed.entries);
                      return `🧾 စာရင်း ${parsed.entries.length} ကြောင်း • လက်ကျန် ${formatNumber(summary.balance)} Ks`;
                    })()
                  : "",
                hrMatch
                  ? (() => {
                      const parsed = parseHr(hrMatch[1]);
                      const summary = summarizeHr(parsed.settings, parsed.salaries, parsed.entries);
                      return `👥 ဝန်ထမ်း ${summary.employees.length} ယောက် • လစာ ${formatNumber(Math.round(summary.totalPay))} Ks`;
                    })()
                  : "",
              ].filter(Boolean).join("  ");
              const cleanSnippet = (snippet || "")
                .replace(/```(ledger|hr)|```|@(opening|standard|otrate|workdays|salary)\|[^\s]*/g, " ")
                .replace(/\|/g, " • ")
                .replace(/\s+/g, " ")
                .trim();
              return (
                <article key={note.id} className="note-card" style={note.color ? { borderLeft: `4px solid ${note.color}` } : undefined}>
                  {selectMode && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={selectedIds.has(note.id)}
                      aria-label="Select note"
                      className={`note-check note-card-check${selectedIds.has(note.id) ? " checked" : ""}`}
                      onClick={() => setSelectedIds((cur) => { const next = new Set(cur); if (next.has(note.id)) next.delete(note.id); else next.add(note.id); return next; })}
                    >{selectedIds.has(note.id) ? "✓" : ""}</button>
                  )}
                  <button className="note-card-main" onClick={() => void openNote(note)}>
                    <strong>{note.pinned ? "📌 " : ""}{note.favorite ? "⭐ " : ""}{note.title || noteTitleFromContent(note.content)}</strong>
                    <span>{tablePreview || cleanSnippet || note.content.replace(/```ledger[\s\S]*?```/g, "🧾 စာရင်းဇယား").replace(/```hr[\s\S]*?```/g, "👥 ဝန်ထမ်းစာရင်း").replace(/\s+/g, " ").slice(0, 120) || "အလွတ် note"}</span>
                    <small>
                      {category ? `${category.icon} ${category.nameMy || category.name} • ` : ""}
                      {fmtDate(note.updatedAt)}
                      {tasks.length ? ` • ✓ ${tasks.filter((t) => t.done).length}/${tasks.length}` : ""}
                      {calcs.length ? ` • 🧮 ${calcs[calcs.length - 1].display}` : ""}
                      {note.reminderAt ? ` • ⏰ ${fmtDateTime(note.reminderAt)}` : ""}
                      {note.tags.length ? ` • ${note.tags.map((t) => `#${t}`).join(" ")}` : ""}
                    </small>
                  </button>
                  <div className="note-card-actions">
                    {view === "trash" ? (
                      <>
                        <button onClick={() => void patchNote(note, { trashedAt: null })}>Restore</button>
                        <button className="danger" onClick={() => void askConfirm("ဒီ note ကို အပြီးဖျက်မလား? ပြန်ယူလို့မရပါ။").then(async (ok) => { if (!ok) return; try { await deleteNoteForever(note.id); setNotes((cur) => cur.filter((n) => n.id !== note.id)); } catch (error) { setNotice(error instanceof Error ? `Note အပြီးဖျက်မရပါ: ${error.message}` : "Note အပြီးဖျက်မရပါ။"); } })}>Delete</button>
                      </>
                    ) : (
                      <>
                        <button aria-label="Pin note" onClick={() => void patchNote(note, { pinned: !note.pinned })}>{note.pinned ? "📌" : "📍"}</button>
                        <button aria-label="Favorite note" onClick={() => void patchNote(note, { favorite: !note.favorite })}>{note.favorite ? "⭐" : "☆"}</button>
                        <button aria-label="Archive or trash" onClick={() => void (note.archivedAt ? patchNote(note, { archivedAt: null }) : trashNote(note))}>{note.archivedAt ? "↩" : "🗑️"}</button>
                      </>
                    )}
                  </div>
                </article>
              );
            }) : (
              <div className="empty-card">
                {query
                  ? "ကိုက်ညီတဲ့ note မတွေ့ပါ။"
                  : categoryFilter && categoryById[categoryFilter]
                    ? `“${categoryById[categoryFilter].nameMy || categoryById[categoryFilter].name}” category ထဲမှာ note မရှိသေးပါ။ ＋ Note နှိပ်ရင် ဒီ category ထဲမှာပဲ သိမ်းပါမယ်။`
                    : "Note မရှိသေးပါ။ ＋ New Note နှိပ်ပြီး စရေးလိုက်ပါ — offline လည်း ရပါတယ်။"}
              </div>
            )}
          </div>

        </>
      )}

      {draft && (
        <div className={`note-editor-overlay ${focusMode ? "focus" : ""}`} role="dialog" aria-modal="true" aria-label="Note editor">
          <div
            className="note-editor"
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (files.length) { e.preventDefault(); void addFiles(files); }
            }}
            onDrop={(e) => {
              const files = [...e.dataTransfer.files];
              if (files.length) { e.preventDefault(); void addFiles(files); }
            }}
          >
            <header className="note-editor-head">
              <button onClick={() => void closeEditor()} aria-label="Back to notes">←</button>
              <span className={`note-save-state ${saveState}`}>
                {saveState === "saving" ? "သိမ်းနေသည်…" : saveState === "error" ? "⚠ သိမ်းမရပါ" : "✓ သိမ်းပြီး"}
              </span>
              <div>
                <button onClick={() => updateDraft({ pinned: !draft.pinned })} aria-label="Pin">{draft.pinned ? "📌" : "📍"}</button>
                <button onClick={() => updateDraft({ favorite: !draft.favorite })} aria-label="Favorite">{draft.favorite ? "⭐" : "☆"}</button>
                <button onClick={() => setFocusMode((v) => !v)} aria-label="Focus mode">{focusMode ? "⤢" : "⛶"}</button>
              </div>
            </header>

            {!focusMode && (
              <div className="note-editor-meta">
                <NoteSelect
                  ariaLabel="Category"
                  value={draft.categoryId || "cat-quick"}
                  onChange={(v) => updateDraft({ categoryId: v })}
                  options={categories.map((c) => ({
                    value: c.id,
                    label: `${c.parentId ? "↳ " : ""}${c.icon} ${c.nameMy || c.name}`,
                  }))}
                />
                <input
                  value={tagsText}
                  onChange={(e) => { setTagsText(e.target.value); updateDraft({ tags: e.target.value.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean).slice(0, 12) }); }}
                  placeholder="tags — shop, money"
                  aria-label="Tags"
                />
                <div className="note-color-row" aria-label="Note color">
                  {NOTE_COLORS.map((color) => (
                    <button key={color} style={{ background: color }} className={draft.color === color ? "active" : ""} onClick={() => updateDraft({ color: draft.color === color ? null : color })} aria-label={`Color ${color}`} />
                  ))}
                </div>
              </div>
            )}

            <input
              className="note-title-input"
              value={draft.title}
              onChange={(e) => updateDraft({ title: e.target.value })}
              placeholder="ခေါင်းစဉ်"
              aria-label="Note title"
            />

            <input ref={fileRef} type="file" hidden multiple onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />

            <NoteBlockEditor
              key={draft.id}
              content={draft.content}
              onChange={(content) => updateDraft({ content })}
              onAttachClick={() => fileRef.current?.click()}
              onVoiceClick={startDictation}
              listening={listening}
              registerInsertText={(fn) => { insertTextRef.current = fn; }}
              autoFocus={!draft.title && !draft.content}
            />

            <div className="note-editor-foot">
              <span>{wordCount(draft.content)} words • {readingMinutes(draft.content)} min • {fmtDateTime(draft.updatedAt)}</span>
              <span className="note-reminder">
                <button onClick={() => setReminderOpen(true)} aria-haspopup="dialog">
                  ⏰ {draft.reminderAt ? fmtDateTime(draft.reminderAt) : "Reminder"}
                </button>
                {draft.reminderAt && (
                  <button aria-label="Clear reminder" onClick={() => updateDraft({ reminderAt: null })}>×</button>
                )}
              </span>
            </div>

            {!focusMode && (
              <>
                <div className="note-ai-bar">
                  <strong>✦ A1 အကူအညီ</strong>
                  <span>နှိပ်မှသာ ဒီ note ကို AI ဆီ ပို့ပါမယ်</span>
                  <div>
                    <button disabled={aiBusy} onClick={() => void aiAction("summarize")}>အတိုချုံး</button>
                    <button disabled={aiBusy} onClick={() => void aiAction("improve")}>ပြင်ရေး</button>
                    <button disabled={aiBusy} onClick={() => void aiAction("expand")}>ချဲ့ရေး</button>
                    <button disabled={aiBusy} onClick={() => void aiAction("translate")}>ဘာသာပြန်</button>
                    <button disabled={aiBusy} onClick={() => void aiAction("tasks")}>Tasks ထုတ်</button>
                    <button disabled={aiBusy} onClick={() => void aiAction("ideas")}>အကြံဉာဏ်</button>
                    <button disabled={aiBusy} onClick={() => void aiAction("ledger")}>🧾 စာရင်းထုတ်</button>
                    <button disabled={aiBusy} onClick={() => void aiAction("hr")}>👥 HR ထုတ်</button>
                  </div>
                  {aiBusy && <p>A1 စဉ်းစားနေပါတယ်…</p>}
                  {aiResult && (
                    <div className="note-ai-result">
                      <strong>{aiResult.title}</strong>
                      <p>{aiResult.text}</p>
                      <div>
                        <button onClick={() => updateDraft({ content: `${draft.content}\n\n## ${aiResult.title}\n${aiResult.text}` })}>Note ထဲ ထည့်</button>
                        <button onClick={() => void askConfirm("Note အကြောင်းအရာကို A1 ရလဒ်နဲ့ အစားထိုးမလား?").then((ok) => { if (ok) updateDraft({ content: aiResult.text }); })}>အစားထိုး</button>
                        <button onClick={() => void navigator.clipboard?.writeText(aiResult.text)}>Copy</button>
                        <button onClick={() => setAiResult(null)}>ပိတ်</button>
                      </div>
                    </div>
                  )}
                </div>

                {attachments.length > 0 && (
                  <div className="note-attachments">
                    <strong>📎 Attachments ({attachments.length})</strong>
                    {attachments.map((a) => (
                      <AttachmentRow key={a.id} attachment={a} onDelete={() => void deleteAttachment(a.id).then(() => setAttachments((cur) => cur.filter((x) => x.id !== a.id)))} />
                    ))}
                  </div>
                )}

                {(draftRelated.length > 0 || draftBacklinks.length > 0) && (
                  <div className="note-related">
                    {draftBacklinks.length > 0 && <p>🔗 ဒီ note ကို ညွှန်းထားသည်: {draftBacklinks.map((n) => (
                      <button key={n.id} onClick={() => void openNote(n)}>{n.title || noteTitleFromContent(n.content)}</button>
                    ))}</p>}
                    {draftRelated.length > 0 && <p>✦ ဆက်စပ် notes: {draftRelated.map((n) => (
                      <button key={n.id} onClick={() => void openNote(n)}>{n.title || noteTitleFromContent(n.content)}</button>
                    ))}</p>}
                  </div>
                )}

                <div className="note-editor-actions">
                  <button onClick={() => exportNote(draft, "md")}>Export .md</button>
                  <button onClick={() => exportNote(draft, "txt")}>Export .txt</button>
                  <button onClick={() => exportNote(draft, "html")}>Export .html</button>
                  <button onClick={() => duplicateNote(draft)}>Duplicate</button>
                  <button onClick={() => void patchNote(draft, { archivedAt: draft.archivedAt ? null : Date.now() }).then((saved) => { if (saved) setDraft(null); })}>
                    {draft.archivedAt ? "Unarchive" : "Archive"}
                  </button>
                  <button className="danger" onClick={() => void trashNote(draft)}>Trash</button>
                </div>

                {draft.versions.length > 0 && (
                  <div className="note-versions">
                    <button
                      type="button"
                      className="note-versions-toggle"
                      aria-expanded={versionsOpen}
                      onClick={() => setVersionsOpen((v) => !v)}
                    >
                      <span>Version history ({draft.versions.length})</span>
                      <i aria-hidden="true">{versionsOpen ? "▴" : "▾"}</i>
                    </button>
                    {versionsOpen && [...draft.versions].reverse().map((v, i) => (
                      <div key={`${v.at}-${i}`}>
                        <span>{fmtDateTime(v.at)} — {v.title || noteTitleFromContent(v.content)}</span>
                        <button onClick={() => void askConfirm("ဒီ version ကို ပြန်ယူမလား? လက်ရှိ စာကို version ထဲ သိမ်းထားပါမယ်။").then((ok) => { if (ok) updateDraft({ title: v.title, content: v.content }); })}>Restore</button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <input ref={importRef} type="file" hidden multiple accept=".md,.txt,.json" onChange={(e) => { if (e.target.files) void importFiles(e.target.files); e.target.value = ""; }} />

      {reminderOpen && draft && (
        <ReminderSheet
          current={draft.reminderAt}
          onClose={() => setReminderOpen(false)}
          onSet={(at) => {
            updateDraft({ reminderAt: at });
            setReminderOpen(false);
            if (at && "Notification" in window && Notification.permission === "default") void Notification.requestPermission();
          }}
        />
      )}

      {settingsOpen && (
        <div className="note-modal-backdrop" role="presentation" onClick={() => setSettingsOpen(false)}>
          <div className="note-settings-sheet" role="dialog" aria-modal="true" aria-label="Note settings" onClick={(e) => e.stopPropagation()}>
            <div className="note-settings-head">
              <div>
                <strong>📝 Note Settings</strong>
                <small>
                  {activeNotes.length} notes{storageText ? ` • ${storageText}` : ""} •{" "}
                  {online ? "Offline လည်း သုံးလို့ရပါတယ်" : "Offline mode"}
                </small>
              </div>
              <button onClick={() => setSettingsOpen(false)} aria-label="Close note settings">×</button>
            </div>

            <div className="note-settings-section">
              <div className="note-settings-section-head">
                <strong>Categories</strong>
                <button onClick={() => void addCategory()}>＋ Category</button>
              </div>
              {categories.filter((c) => !c.parentId).map((c) => (
                <div key={c.id}>
                  <div className="note-settings-row">
                    <i style={{ background: c.color }} />
                    <span>{c.icon} {c.nameMy || c.name}</span>
                    <small>{notes.filter((n) => n.categoryId === c.id && !n.trashedAt).length}</small>
                    <button onClick={() => void addCategory(c.id)}>＋ Sub</button>
                    <button onClick={() => void renameCategory(c)}>Rename</button>
                    <button className="danger" onClick={() => void removeCategory(c)}>Delete</button>
                  </div>
                  {categories.filter((sub) => sub.parentId === c.id).map((sub) => (
                    <div key={sub.id} className="note-settings-row sub">
                      <i style={{ background: sub.color }} />
                      <span>↳ {sub.icon} {sub.nameMy || sub.name}</span>
                      <small>{notes.filter((n) => n.categoryId === sub.id && !n.trashedAt).length}</small>
                      <button onClick={() => void renameCategory(sub)}>Rename</button>
                      <button className="danger" onClick={() => void removeCategory(sub)}>Delete</button>
                    </div>
                  ))}
                </div>
              ))}
            </div>

            <div className="note-settings-section">
              <div className="note-settings-section-head"><strong>Data</strong></div>
              <div className="note-settings-actions">
                <button onClick={() => void exportBackup()}>⬇ Backup ထုတ်မယ်</button>
                <button onClick={() => importRef.current?.click()}>⬆ Import / Restore</button>
              </div>
              <p>Note တွေက ဒီ device ထဲမှာပဲ သိမ်းထားပါတယ်။ Device ပြောင်းရင် backup file နဲ့ ရွှေ့ပါ။</p>
            </div>
          </div>
        </div>
      )}

      {modal && (
        <div className="note-modal-backdrop" role="presentation" onClick={() => { (modal.resolve as (v: string | boolean | null) => void)(modal.kind === "prompt" ? null : false); setModal(null); }}>
          <div className="note-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <strong>{modal.title}</strong>
            {modal.kind === "prompt" && (
              <input
                autoFocus
                value={modal.value}
                onChange={(e) => setModal({ ...modal, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { modal.resolve(modal.value); setModal(null); }
                }}
                aria-label={modal.title}
              />
            )}
            <div>
              <button onClick={() => { (modal.resolve as (v: string | boolean | null) => void)(modal.kind === "prompt" ? null : false); setModal(null); }}>မလုပ်တော့ပါ</button>
              <button
                className="primary"
                onClick={() => {
                  if (modal.kind === "prompt") modal.resolve(modal.value);
                  else modal.resolve(true);
                  setModal(null);
                }}
              >အတည်ပြုပါ</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function AttachmentRow({ attachment, onDelete }: { attachment: NoteAttachment; onDelete: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(attachment.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [attachment]);
  return (
    <div className="note-attachment-row">
      {attachment.type.startsWith("image/") && url ? <img src={url} alt={attachment.name} /> : <span>📄</span>}
      <div>
        <strong>{attachment.name}</strong>
        <small>{(attachment.size / 1024).toFixed(0)} KB • {attachment.type || "file"}</small>
      </div>
      {url && <a href={url} download={attachment.name}>Download</a>}
      <button onClick={onDelete} aria-label="Delete attachment">×</button>
    </div>
  );
}

function CalendarView({
  notes, cursor, onCursor, onDay, onOpen,
}: {
  notes: Note[];
  cursor: { y: number; m: number };
  onCursor: (c: { y: number; m: number }) => void;
  onDay: (key: string) => void;
  onOpen: (note: Note) => void;
}) {
  const first = new Date(cursor.y, cursor.m, 1);
  const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const startBlank = first.getDay();
  const monthName = first.toLocaleDateString("my-MM", { month: "long", year: "numeric" });
  const move = (delta: number) => {
    const d = new Date(cursor.y, cursor.m + delta, 1);
    onCursor({ y: d.getFullYear(), m: d.getMonth() });
  };
  return (
    <div className="note-calendar">
      <div className="note-calendar-head">
        <button onClick={() => move(-1)} aria-label="Previous month">←</button>
        <strong>{monthName}</strong>
        <button onClick={() => move(1)} aria-label="Next month">→</button>
      </div>
      <p>နေ့ရက် နှိပ်ရင် အဲဒီနေ့ Journal note ဖွင့်/ဖန်တီးပေးပါမယ်။</p>
      <div className="note-calendar-grid">
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => <span key={d} className="dow">{d}</span>)}
        {Array.from({ length: startBlank }).map((_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: daysInMonth }).map((_, i) => {
          const day = i + 1;
          const key = `${cursor.y}-${String(cursor.m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const dayNotes = notes.filter((n) => n.journalDate === key || todayKey(new Date(n.updatedAt)) === key);
          return (
            <button key={key} className={key === todayKey() ? "today" : ""} onClick={() => onDay(key)}>
              {day}
              {dayNotes.length > 0 && <i>{dayNotes.length}</i>}
            </button>
          );
        })}
      </div>
      <div className="note-calendar-list">
        {notes.filter((n) => n.journalDate).slice(0, 8).map((n) => (
          <button key={n.id} onClick={() => onOpen(n)}>📔 {n.journalDate} — {n.title || noteTitleFromContent(n.content)}</button>
        ))}
      </div>
    </div>
  );
}

// In-app dropdown: replaces the browser-native <select> popup, which
// renders as a huge system card on Android and breaks the design.
// Closes on outside tap or Escape (no blur-timer races on touch).
function NoteSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder,
  dropUp = false,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  dropUp?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span className="note-select" ref={rootRef}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{selected?.label || placeholder || "Select"}</span>
        <i aria-hidden="true">▾</i>
      </button>
      {open && (
        <span className={`note-select-menu${dropUp ? " menu-up" : ""}`} role="listbox" aria-label={ariaLabel}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={option.value === value ? "active" : ""}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              <span>{option.label}</span>
              {option.value === value && <b>✓</b>}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

// In-app reminder picker: preset chips + custom day/time steppers.
// Replaces the native datetime-local picker card.
function ReminderSheet({
  current,
  onClose,
  onSet,
}: {
  current: number | null;
  onClose: () => void;
  onSet: (at: number | null) => void;
}) {
  const [now] = useState(() => Date.now());
  const [dayOffset, setDayOffset] = useState(1);
  const [hour, setHour] = useState(9);
  const [minute, setMinute] = useState(0);
  const customAt = reminderAtOffset(now, dayOffset, hour, minute);
  const customValid = customAt > now;
  const dayLabel = dayOffset === 0 ? "ဒီနေ့" : dayOffset === 1 ? "မနက်ဖြန်" : `နောက် ${dayOffset} ရက်`;

  return (
    <div className="note-modal-backdrop" role="presentation" onClick={onClose}>
      <div className="note-reminder-sheet" role="dialog" aria-modal="true" aria-label="Reminder" onClick={(e) => e.stopPropagation()}>
        <div className="note-settings-head">
          <div>
            <strong>⏰ Reminder သတ်မှတ်မယ်</strong>
            <small>{current ? `လက်ရှိ: ${fmtDateTime(current)}` : "အချိန်ရွေးပါ — app ဖွင့်ထားချိန် အသိပေးပါမယ်"}</small>
          </div>
          <button onClick={onClose} aria-label="Close reminder">×</button>
        </div>

        <div className="note-reminder-presets">
          {reminderPresets(now).map((preset) => (
            <button key={preset.id} onClick={() => onSet(preset.at)}>
              <span>{preset.label}</span>
              <small>{fmtDateTime(preset.at)}</small>
            </button>
          ))}
        </div>

        <div className="note-reminder-custom">
          <strong>ကိုယ်တိုင် ရွေးမယ်</strong>
          <div className="note-reminder-row">
            <span>နေ့</span>
            <div className="note-stepper">
              <button aria-label="Previous day" onClick={() => setDayOffset((v) => Math.max(0, v - 1))} disabled={dayOffset === 0}>−</button>
              <b>{dayLabel}</b>
              <button aria-label="Next day" onClick={() => setDayOffset((v) => Math.min(60, v + 1))}>＋</button>
            </div>
          </div>
          <div className="note-reminder-row">
            <span>အချိန်</span>
            <div className="note-reminder-time">
              <NoteSelect
                dropUp
                ariaLabel="Reminder hour"
                value={String(hour)}
                onChange={(v) => setHour(Number(v))}
                options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, "0")} နာရီ` }))}
              />
              <NoteSelect
                dropUp
                ariaLabel="Reminder minute"
                value={String(minute)}
                onChange={(v) => setMinute(Number(v))}
                options={[0, 15, 30, 45].map((m) => ({ value: String(m), label: `${String(m).padStart(2, "0")} မိနစ်` }))}
              />
            </div>
          </div>
          <p className={customValid ? "" : "warn"}>
            {customValid ? `⏰ ${fmtDateTime(customAt)} မှာ အသိပေးပါမယ်` : "ဒီအချိန်က ကျော်သွားပြီ — နောက်နေ့/နောက်အချိန် ရွေးပါ"}
          </p>
          <div className="note-reminder-actions">
            {current && <button className="danger" onClick={() => onSet(null)}>Reminder ဖျက်မယ်</button>}
            <button onClick={onClose}>မလုပ်တော့ပါ</button>
            <button className="primary" disabled={!customValid} onClick={() => onSet(customAt)}>သတ်မှတ်မယ်</button>
          </div>
        </div>
      </div>
    </div>
  );
}
