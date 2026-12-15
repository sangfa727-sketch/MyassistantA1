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
  extractTasks,
  formatNumber,
  noteTitleFromContent,
  readingMinutes,
  relatedNotes,
  searchNotes,
  toggleTaskLine,
  wordCount,
} from "../lib/note-core.mjs";
import {
  deleteAttachment,
  deleteCategory,
  deleteNoteForever,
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

export default function NoteWorkspace({ memorySummary = "" }: { memorySummary?: string }) {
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
  const [preview, setPreview] = useState(false);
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
  const [tagsText, setTagsText] = useState("");
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef<Note | null>(null);
  draftRef.current = draft;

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

  async function persist(note: Note) {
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
    } catch {
      setSaveState("error");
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
      await persist(draftRef.current);
    }
    const note = newNote(partial);
    await persist(note);
    if (open) {
      setTagsText(note.tags.join(", "));
      setDraft(note);
      setPreview(false);
      setAttachments([]);
      setTimeout(() => editorRef.current?.focus(), 60);
    }
    return note;
  }

  async function openNote(note: Note) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (draftRef.current && draftRef.current.id !== note.id) await persist(draftRef.current);
    setTagsText(note.tags.join(", "));
    setDraft(note);
    setPreview(false);
    setAiResult(null);
    try {
      setAttachments(await loadAttachments(note.id));
    } catch {
      setAttachments([]);
    }
  }

  async function closeEditor() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const current = draftRef.current;
    if (current) {
      if (!current.title.trim() && !current.content.trim() && attachments.length === 0) {
        await deleteNoteForever(current.id).catch(() => {});
        setNotes((cur) => cur.filter((n) => n.id !== current.id));
      } else {
        await persist(current);
      }
    }
    setDraft(null);
    setAiResult(null);
    setFocusMode(false);
  }

  async function patchNote(note: Note, patch: Partial<Note>) {
    const next = { ...note, ...patch, updatedAt: Date.now() };
    if (draftRef.current?.id === note.id) setDraft(next);
    await persist(next);
  }

  async function trashNote(note: Note) {
    await patchNote(note, { trashedAt: Date.now() });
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

  // ---- Smart calculation inside the editor ----
  const calculations = useMemo(() => (draft ? evaluateNoteCalculations(draft.content) : []), [draft?.content]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cursorLine, setCursorLine] = useState(0);
  const rawCursorCalc = calculations.find((c) => c.line === cursorLine) || null;
  const cursorLineText = draft ? (draft.content.split("\n")[cursorLine] || "").trim() : "";
  const cursorCalc = rawCursorCalc && cursorLineText.endsWith("=") ? rawCursorCalc : null;

  function insertCalcAnswer() {
    const el = editorRef.current;
    if (!el || !draft || !cursorCalc) return;
    const lines = draft.content.split("\n");
    const line = lines[cursorCalc.line] || "";
    if (/=\s*\S/.test(line) && !line.trim().endsWith("=")) return; // answer already written
    lines[cursorCalc.line] = `${line.replace(/\s+$/, "")} ${cursorCalc.display}`;
    updateDraft({ content: lines.join("\n") });
  }

  function onEditorKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && cursorCalc && cursorCalc.line === cursorLine) {
      const line = (draft?.content.split("\n")[cursorLine] || "").trim();
      if (line.endsWith("=")) {
        e.preventDefault();
        insertCalcAnswer();
        // then a fresh line, cursor at its start
        setTimeout(() => {
          const el = editorRef.current;
          if (!el || !draftRef.current) return;
          const lines = draftRef.current.content.split("\n");
          lines.splice(cursorLine + 1, 0, "");
          updateDraft({ content: lines.join("\n") });
          const pos = lines.slice(0, cursorLine + 1).join("\n").length + 1;
          setTimeout(() => el.setSelectionRange(pos, pos), 30);
        }, 30);
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (draftRef.current) void persist(draftRef.current);
    }
  }

  function wrapSelection(before: string, after = before, linePrefix = "") {
    const el = editorRef.current;
    if (!el || !draft) return;
    const { selectionStart: start, selectionEnd: end, value } = el;
    let next: string;
    let cursor: number;
    if (linePrefix) {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      next = value.slice(0, lineStart) + linePrefix + value.slice(lineStart);
      cursor = end + linePrefix.length;
    } else {
      const selected = value.slice(start, end) || "text";
      next = value.slice(0, start) + before + selected + after + value.slice(end);
      cursor = start + before.length + selected.length + after.length;
    }
    updateDraft({ content: next });
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(cursor, cursor);
    }, 30);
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
      } catch {
        setNotice("Attachment သိမ်းလို့မရပါ။ ဒီ browser မှာ IndexedDB မရနိုင်ပါ။");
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
        body: JSON.stringify({ message: prompt, memory: memorySummary || undefined }),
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

  async function aiAction(kind: "summarize" | "improve" | "expand" | "translate" | "tasks" | "ideas") {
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
    };
    const titles: Record<typeof kind, string> = {
      summarize: "A1 အတိုချုံး", improve: "A1 ပြင်ရေးထားသည်", expand: "A1 ချဲ့ရေးထားသည်",
      translate: "A1 ဘာသာပြန်", tasks: "A1 ထုတ်ပေးသော Tasks", ideas: "A1 အကြံဉာဏ်များ",
    };
    setAiBusy(true);
    setAiResult(null);
    try {
      const reply = await callA1(`${instructions[kind]}\n\n--- NOTE: ${draft.title || "Untitled"} ---\n${text.slice(0, 6000)}`);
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
      if (text && draftRef.current) {
        updateDraft({ content: `${draftRef.current.content}${draftRef.current.content.endsWith("\n") || !draftRef.current.content ? "" : "\n"}${text}` });
      }
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    r.start();
  }

  // ---- Categories ----
  async function addCategory(parentId: string | null = null) {
    const name = prompt(parentId ? "Sub-category အမည်ရေးပါ" : "Category အသစ် အမည်ရေးပါ");
    if (!name?.trim()) return;
    const category: NoteCategory = {
      id: crypto.randomUUID(),
      name: name.trim().slice(0, 60),
      icon: "📁",
      color: NOTE_COLORS[categories.length % NOTE_COLORS.length],
      parentId,
    };
    await saveCategory(category);
    setCategories((cur) => [...cur, category]);
  }
  async function renameCategory(category: NoteCategory) {
    const name = prompt("Category အမည်အသစ်", category.name);
    if (!name?.trim()) return;
    const next = { ...category, name: name.trim().slice(0, 60), nameMy: undefined };
    await saveCategory(next);
    setCategories((cur) => cur.map((c) => (c.id === next.id ? next : c)));
  }
  async function removeCategory(category: NoteCategory) {
    if (!confirm(`"${category.name}" category ကို ဖျက်မလား? Note တွေက Quick Notes ထဲ ရွှေ့သွားပါမယ်။`)) return;
    for (const note of notes.filter((n) => n.categoryId === category.id)) {
      await persist({ ...note, categoryId: "cat-quick", updatedAt: Date.now() });
    }
    for (const child of categories.filter((c) => c.parentId === category.id)) {
      const next = { ...child, parentId: null };
      await saveCategory(next);
      setCategories((cur) => cur.map((c) => (c.id === next.id ? next : c)));
    }
    await deleteCategory(category.id);
    setCategories((cur) => cur.filter((c) => c.id !== category.id));
    if (categoryFilter === category.id) setCategoryFilter(null);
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
    const allAttachments = await loadAllAttachments().catch(() => [] as NoteAttachment[]);
    const encoded = await Promise.all(
      allAttachments.map(
        (a) =>
          new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve({ id: a.id, noteId: a.noteId, name: a.name, type: a.type, size: a.size, createdAt: a.createdAt, dataUrl: reader.result });
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(a.blob);
          })
      )
    );
    const backup = { app: "MyAssistantA1", kind: "a1-note-backup", version: 1, exportedAt: new Date().toISOString(), notes, categories, attachments: encoded.filter(Boolean) };
    download(`a1-notes-backup-${todayKey()}.json`, new Blob([JSON.stringify(backup)], { type: "application/json" }));
    setNotice("Backup file ထုတ်ပြီးပါပြီ။ ဒီ file ကို လုံခြုံတဲ့နေရာမှာ သိမ်းပါ။");
  }

  async function importFiles(files: FileList) {
    for (const file of [...files]) {
      try {
        if (file.name.toLowerCase().endsWith(".json")) {
          const data = JSON.parse(await file.text());
          if (data.kind !== "a1-note-backup" || !Array.isArray(data.notes)) throw new Error("backup format မမှန်ပါ");
          const idMap = new Map<string, string>();
          for (const raw of data.notes as Note[]) {
            const exists = notes.some((n) => n.id === raw.id);
            const note: Note = { ...newNote(), ...raw, id: exists ? crypto.randomUUID() : raw.id };
            idMap.set(raw.id, note.id);
            await persist(note);
          }
          for (const raw of (data.categories || []) as NoteCategory[]) {
            if (!categories.some((c) => c.id === raw.id)) {
              await saveCategory(raw);
              setCategories((cur) => [...cur, raw]);
            }
          }
          for (const raw of data.attachments || []) {
            if (!raw.dataUrl) continue;
            const blob = await (await fetch(raw.dataUrl)).blob();
            await saveAttachment({ id: crypto.randomUUID(), noteId: idMap.get(raw.noteId) || raw.noteId, name: raw.name, type: raw.type, size: raw.size, createdAt: raw.createdAt, blob }).catch(() => {});
          }
          setNotice("Backup ကို ပြန်ထည့်ပြီးပါပြီ။");
        } else {
          const text = await file.text();
          await createNote({ title: file.name.replace(/\.(md|txt)$/i, ""), content: text }, false);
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
    if (draftRef.current) void saveNote(draftRef.current).catch(() => {});
  }, []);

  const draftRelated = draft ? relatedNotes(draft, notes) : [];
  const draftBacklinks = draft ? backlinksFor(draft, notes) : [];

  if (!ready) return <section className="note-page"><div className="empty-card">Note ဖွင့်နေပါတယ်…</div></section>;

  return (
    <section className="note-page">
      <div className="note-head">
        <div>
          <span className="eyebrow">A1 NOTE • SECOND BRAIN</span>
          <h1>Note <span>မှတ်စု</span></h1>
          <p>{online ? "Offline လည်း သုံးလို့ရပါတယ်" : "Offline mode — note တွေ ဒီ device ထဲမှာ သိမ်းနေပါတယ်"} • {activeNotes.length} notes{storageText ? ` • ${storageText}` : ""}</p>
        </div>
        <button className="note-new-btn" onClick={() => void createNote()}>＋ New Note</button>
      </div>

      {notice && (
        <div className="note-notice" role="status">
          <span>{notice}</span>
          <button onClick={() => setNotice("")} aria-label="Dismiss">×</button>
        </div>
      )}

      <div className="note-search-row">
        <label className="note-search">
          <span>🔎</span>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Note ရှာပါ — title, စာ, tag, category…" aria-label="Search notes" />
          {query && <button onClick={() => setQuery("")} aria-label="Clear search">×</button>}
        </label>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort notes">
          <option value="updated">Recent</option>
          <option value="created">Newest</option>
          <option value="title">Title A–Z</option>
        </select>
      </div>

      <nav className="note-view-chips" aria-label="Note views">
        {VIEWS.map((v) => (
          <button key={v.id} className={view === v.id ? "active" : ""} onClick={() => { setView(v.id); setSelectMode(false); setSelectedIds(new Set()); }}>
            {v.icon} {v.label}
          </button>
        ))}
      </nav>

      <div className="note-category-row" aria-label="Categories">
        <button className={!categoryFilter ? "active" : ""} onClick={() => setCategoryFilter(null)}>All</button>
        {categories.filter((c) => !c.parentId).map((c) => (
          <span key={c.id} className="note-category-group">
            <button className={categoryFilter === c.id ? "active" : ""} onClick={() => setCategoryFilter(categoryFilter === c.id ? null : c.id)}>
              <i style={{ background: c.color }} />{c.icon} {c.nameMy || c.name}
            </button>
            {categories.filter((sub) => sub.parentId === c.id).map((sub) => (
              <button key={sub.id} className={`sub ${categoryFilter === sub.id ? "active" : ""}`} onClick={() => setCategoryFilter(categoryFilter === sub.id ? null : sub.id)}>
                {sub.icon} {sub.nameMy || sub.name}
              </button>
            ))}
          </span>
        ))}
        <button className="note-manage-btn" onClick={() => void addCategory()}>＋ Category</button>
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
          <input ref={importRef} type="file" hidden multiple accept=".md,.txt,.json" onChange={(e) => { if (e.target.files) void importFiles(e.target.files); e.target.value = ""; }} />

          {selectMode && selectedIds.size > 0 && (
            <div className="note-bulk-bar">
              <span>{selectedIds.size} ရွေးထားသည်</span>
              <button onClick={() => void Promise.all(notes.filter((n) => selectedIds.has(n.id)).map((n) => patchNote(n, { archivedAt: Date.now() })))}>Archive</button>
              <button onClick={() => void Promise.all(notes.filter((n) => selectedIds.has(n.id)).map((n) => patchNote(n, { trashedAt: Date.now() })))}>Trash</button>
              <select
                defaultValue=""
                aria-label="Move selected to category"
                onChange={(e) => {
                  if (!e.target.value) return;
                  void Promise.all(notes.filter((n) => selectedIds.has(n.id)).map((n) => patchNote(n, { categoryId: e.target.value })));
                }}
              >
                <option value="">Move to…</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.nameMy || c.name}</option>)}
              </select>
            </div>
          )}

          <div className="note-list">
            {visibleNotes.length ? visibleNotes.map(({ note, snippet }) => {
              const category = note.categoryId ? categoryById[note.categoryId] : null;
              const calcs = evaluateNoteCalculations(note.content);
              const tasks = extractTasks(note.content);
              return (
                <article key={note.id} className="note-card" style={note.color ? { borderLeft: `4px solid ${note.color}` } : undefined}>
                  {selectMode && (
                    <input
                      type="checkbox"
                      checked={selectedIds.has(note.id)}
                      aria-label="Select note"
                      onChange={(e) => setSelectedIds((cur) => { const next = new Set(cur); if (e.target.checked) next.add(note.id); else next.delete(note.id); return next; })}
                    />
                  )}
                  <button className="note-card-main" onClick={() => void openNote(note)}>
                    <strong>{note.pinned ? "📌 " : ""}{note.favorite ? "⭐ " : ""}{note.title || noteTitleFromContent(note.content)}</strong>
                    <span>{snippet || note.content.replace(/\s+/g, " ").slice(0, 120) || "အလွတ် note"}</span>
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
                        <button className="danger" onClick={() => { if (confirm("ဒီ note ကို အပြီးဖျက်မလား? ပြန်ယူလို့မရပါ။")) void deleteNoteForever(note.id).then(() => setNotes((cur) => cur.filter((n) => n.id !== note.id))); }}>Delete</button>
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
                {query ? "ကိုက်ညီတဲ့ note မတွေ့ပါ။" : "Note မရှိသေးပါ။ ＋ New Note နှိပ်ပြီး စရေးလိုက်ပါ — offline လည်း ရပါတယ်။"}
              </div>
            )}
          </div>

          {categoryFilter && categoryById[categoryFilter] && (
            <div className="note-category-manage">
              <span>{categoryById[categoryFilter].icon} {categoryById[categoryFilter].name}</span>
              <button onClick={() => void addCategory(categoryFilter)}>＋ Sub-category</button>
              <button onClick={() => void renameCategory(categoryById[categoryFilter])}>Rename</button>
              <button className="danger" onClick={() => void removeCategory(categoryById[categoryFilter])}>Delete category</button>
            </div>
          )}
        </>
      )}

      {draft && (
        <div className={`note-editor-overlay ${focusMode ? "focus" : ""}`} role="dialog" aria-modal="true" aria-label="Note editor">
          <div className="note-editor">
            <header className="note-editor-head">
              <button onClick={() => void closeEditor()} aria-label="Back to notes">←</button>
              <span className={`note-save-state ${saveState}`}>
                {saveState === "saving" ? "သိမ်းနေသည်…" : saveState === "error" ? "⚠ သိမ်းလို့မရပါ" : "✓ သိမ်းပြီး (offline ရသည်)"}
              </span>
              <div>
                <button onClick={() => updateDraft({ pinned: !draft.pinned })} aria-label="Pin">{draft.pinned ? "📌" : "📍"}</button>
                <button onClick={() => updateDraft({ favorite: !draft.favorite })} aria-label="Favorite">{draft.favorite ? "⭐" : "☆"}</button>
                <button onClick={() => setPreview((v) => !v)}>{preview ? "✎ Edit" : "👁 Preview"}</button>
                <button onClick={() => setFocusMode((v) => !v)} aria-label="Focus mode">{focusMode ? "⤢" : "⛶"}</button>
              </div>
            </header>

            {!focusMode && (
              <div className="note-editor-meta">
                <select value={draft.categoryId || "cat-quick"} onChange={(e) => updateDraft({ categoryId: e.target.value })} aria-label="Category">
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.parentId ? "↳ " : ""}{c.icon} {c.nameMy || c.name}</option>)}
                </select>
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
              placeholder="ခေါင်းစဉ် (မရေးလည်း ရပါတယ်)"
              aria-label="Note title"
            />

            {!preview && (
              <div className="note-toolbar" aria-label="Formatting">
                <button onClick={() => wrapSelection("", "", "# ")}>H1</button>
                <button onClick={() => wrapSelection("", "", "## ")}>H2</button>
                <button onClick={() => wrapSelection("**")}><b>B</b></button>
                <button onClick={() => wrapSelection("*")}><i>I</i></button>
                <button onClick={() => wrapSelection("~~")}><s>S</s></button>
                <button onClick={() => wrapSelection("==")}>Highlight</button>
                <button onClick={() => wrapSelection("", "", "- ")}>• List</button>
                <button onClick={() => wrapSelection("", "", "1. ")}>1. List</button>
                <button onClick={() => wrapSelection("", "", "- [ ] ")}>☑ Task</button>
                <button onClick={() => wrapSelection("", "", "> ")}>Quote</button>
                <button onClick={() => wrapSelection("`")}>Code</button>
                <button onClick={() => wrapSelection("[[", "]]")}>[[Link]]</button>
                <button onClick={() => fileRef.current?.click()}>📎 File</button>
                <button onClick={startDictation} className={listening ? "active" : ""}>{listening ? "● နားထောင်နေသည်" : "🎙 Voice"}</button>
              </div>
            )}
            <input ref={fileRef} type="file" hidden multiple onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />

            {preview ? (
              <div className="note-preview">
                <NotePreview content={draft.content} onOpenTitle={(title) => {
                  const target = notes.find((n) => (n.title || "").toLowerCase() === title.toLowerCase() && !n.trashedAt);
                  if (target) void openNote(target);
                  else void createNote({ title });
                }} />
              </div>
            ) : (
              <textarea
                ref={editorRef}
                className="note-textarea"
                value={draft.content}
                onChange={(e) => {
                  updateDraft({ content: e.target.value });
                  setCursorLine(e.target.value.slice(0, e.target.selectionStart).split("\n").length - 1);
                }}
                onSelect={(e) => setCursorLine(e.currentTarget.value.slice(0, e.currentTarget.selectionStart).split("\n").length - 1)}
                onKeyDown={onEditorKeyDown}
                onPaste={(e) => {
                  const files = [...e.clipboardData.files];
                  if (files.length) { e.preventDefault(); void addFiles(files); }
                }}
                onDrop={(e) => {
                  const files = [...e.dataTransfer.files];
                  if (files.length) { e.preventDefault(); void addFiles(files); }
                }}
                placeholder={"ဒီမှာ စရေးလိုက်ပါ…\n\nဥပမာ:\n12-5=\nrent = 500000\nfood = 200000\nrent+food=\n- [ ] လုပ်စရာ"}
                aria-label="Note content"
              />
            )}

            {cursorCalc && !preview && (
              <button className="note-calc-hint" onClick={insertCalcAnswer}>
                🧮 {cursorCalc.expression} = <strong>{cursorCalc.display}</strong>
                <span>Enter / ဒီနေရာ နှိပ်ရင် အဖြေ ထည့်ပေးမယ်</span>
              </button>
            )}

            <div className="note-editor-foot">
              <span>{wordCount(draft.content)} words • {readingMinutes(draft.content)} min • {fmtDateTime(draft.updatedAt)}</span>
              <label>
                ⏰
                <input
                  type="datetime-local"
                  value={draft.reminderAt ? new Date(draft.reminderAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ""}
                  onChange={(e) => {
                    const value = e.target.value ? new Date(e.target.value).getTime() : null;
                    updateDraft({ reminderAt: value });
                    if (value && "Notification" in window && Notification.permission === "default") void Notification.requestPermission();
                  }}
                  aria-label="Reminder"
                />
              </label>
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
                  </div>
                  {aiBusy && <p>A1 စဉ်းစားနေပါတယ်…</p>}
                  {aiResult && (
                    <div className="note-ai-result">
                      <strong>{aiResult.title}</strong>
                      <p>{aiResult.text}</p>
                      <div>
                        <button onClick={() => updateDraft({ content: `${draft.content}\n\n## ${aiResult.title}\n${aiResult.text}` })}>Note ထဲ ထည့်</button>
                        <button onClick={() => { if (confirm("Note အကြောင်းအရာကို A1 ရလဒ်နဲ့ အစားထိုးမလား?")) updateDraft({ content: aiResult.text }); }}>အစားထိုး</button>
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
                  <button onClick={() => void patchNote(draft, { archivedAt: draft.archivedAt ? null : Date.now() }).then(() => setDraft(null))}>
                    {draft.archivedAt ? "Unarchive" : "Archive"}
                  </button>
                  <button className="danger" onClick={() => void trashNote(draft)}>Trash</button>
                </div>

                {draft.versions.length > 0 && (
                  <details className="note-versions">
                    <summary>Version history ({draft.versions.length})</summary>
                    {[...draft.versions].reverse().map((v, i) => (
                      <div key={`${v.at}-${i}`}>
                        <span>{fmtDateTime(v.at)} — {v.title || noteTitleFromContent(v.content)}</span>
                        <button onClick={() => { if (confirm("ဒီ version ကို ပြန်ယူမလား? လက်ရှိ စာကို version ထဲ သိမ်းထားပါမယ်။")) updateDraft({ title: v.title, content: v.content }); }}>Restore</button>
                      </div>
                    ))}
                  </details>
                )}
              </>
            )}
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

// Safe markdown-lite preview: everything is rendered as React text,
// never as raw HTML, so note content cannot inject markup.
function renderInline(text: string, onOpenTitle: (title: string) => void, keyPrefix: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|==[^=]+==|`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\(https?:\/\/[^)]+\))/g);
  return parts.map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={key}>{part.slice(1, -1)}</em>;
    if (part.startsWith("~~")) return <s key={key}>{part.slice(2, -2)}</s>;
    if (part.startsWith("==")) return <mark key={key}>{part.slice(2, -2)}</mark>;
    if (part.startsWith("`")) return <code key={key}>{part.slice(1, -1)}</code>;
    if (part.startsWith("[[")) {
      const title = part.slice(2, -2);
      return <button key={key} className="note-internal-link" onClick={() => onOpenTitle(title)}>{title}</button>;
    }
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link) return <a key={key} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
    return <span key={key}>{part}</span>;
  });
}

function NotePreview({ content, onOpenTitle }: { content: string; onOpenTitle: (title: string) => void }) {
  const calculations = evaluateNoteCalculations(content);
  const calcByLine = new Map(calculations.map((c) => [c.line, c]));
  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }
    if (trimmed.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={i}>{code.join("\n")}</pre>);
      continue;
    }
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const Tag = (`h${Math.min(level + 1, 6)}`) as keyof React.JSX.IntrinsicElements;
      blocks.push(<Tag key={i}>{renderInline(heading[2], onOpenTitle, `h${i}`)}</Tag>);
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) { blocks.push(<hr key={i} />); i++; continue; }
    if (trimmed.startsWith("> ")) { blocks.push(<blockquote key={i}>{renderInline(trimmed.slice(2), onOpenTitle, `q${i}`)}</blockquote>); i++; continue; }
    if (/^\|.*\|$/.test(trimmed)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        const cells = lines[i].trim().slice(1, -1).split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      blocks.push(
        <table key={i}><tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{renderInline(cell, onOpenTitle, `t${i}-${r}-${c}`)}</td>)}</tr>)}</tbody></table>
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const items: { text: string; task: boolean | null; line: number }[] = [];
      while (i < lines.length && (/^\s*[-*]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
        const task = lines[i].match(/^\s*[-*]\s+\[( |x|X)\]\s+(.+)$/);
        items.push(task
          ? { text: task[2], task: task[1].toLowerCase() === "x", line: i }
          : { text: lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ""), task: null, line: i });
        i++;
      }
      blocks.push(
        <ul key={i} className="note-preview-list">
          {items.map((item) => (
            <li key={item.line} className={item.task ? "done" : ""}>
              {item.task !== null && <span>{item.task ? "☑" : "☐"} </span>}
              {renderInline(item.text, onOpenTitle, `li${item.line}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }
    const calc = calcByLine.get(i);
    blocks.push(
      <p key={i} className={calc ? "note-preview-calc" : ""}>
        {renderInline(line, onOpenTitle, `p${i}`)}
        {calc && !/=\s*\S/.test(trimmed) && <strong> {formatNumber(calc.value)}</strong>}
      </p>
    );
    i++;
  }
  return <>{blocks.length ? blocks : <p className="note-preview-empty">အလွတ် note ပါ။ Edit နှိပ်ပြီး စရေးပါ။</p>}</>;
}
