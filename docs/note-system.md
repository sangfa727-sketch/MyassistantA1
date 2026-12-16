# A1 Note — architecture & milestone status

## Audit findings (before this change)
- Single-page Next.js app (`app/page.tsx`, tabs: home / a1 / chat / tasks / me).
- Chat goes to server `/api/chat` (OpenAI-compatible provider, Neon session
  messages). Tasks/memory/chat history live in `localStorage`.
- There is **no account authentication, no per-user authorization, and no
  notes backend**. The session cookie is explicitly not user identity
  (see README security baseline).
- GitHub Pages serves the static UI only; `/api/*` needs a Next.js host.

## What this milestone delivers (offline-first, on-device)
- Dedicated **Note** action (home card + bottom nav). The old Quick actions
  (Write / Translate / Ideas / Learn / Code / Plan) are hidden: they only
  sent a canned chat prompt and could not really perform the action.
- Companion heading renamed: "A1 နဲ့ အတူတူနေပါ" → "A1 နဲ့အလုပ်စမယ်".
- Notes in **IndexedDB** (`lib/note-store.ts`): create/edit/read/search with
  no connection; autosave with visible saved/saving/error state; empty
  notes are cleaned up on close; localStorage fallback if IndexedDB is
  unavailable (attachments excluded in fallback).
- Editor: title optional, type immediately, markdown-lite toolbar
  (headings, bold/italic/strike/highlight, lists, checklists, quote, code,
  `[[internal links]]`), safe preview (rendered as React text, never raw
  HTML), focus mode, word count / reading time, version history (cap 20),
  voice dictation where the browser supports it, paste/drag-drop files.
- **Smart calculation** (`lib/note-core.mjs`, safe parser, no eval):
  `12-5=` → 7 (Enter or tap inserts the answer), Burmese digits
  `၁၂−၅=`, `× ÷ −`, thousands commas, postfix percent, named values
  (`rent = 500000` then `rent+food=`), and `total=` summing results above.
- Organization: categories + sub-categories (custom create/rename/delete,
  notes move to Quick Notes on delete), tags + tag filter, color labels,
  pin, favorite, archive, trash with restore/permanent delete, duplicate,
  bulk select (archive / trash / move), sort, instant search across
  title/content/tags/category with ranking and snippets.
- Dashboard: quick capture, today's journal, open-task count, pinned,
  upcoming reminders, templates (daily, meeting, business, project,
  finance, learning, idea, weekly, research).
- Tasks view aggregates `- [ ]` checklists across notes; toggling updates
  the source note. Calendar view opens/creates the daily journal note.
- Attachments: files/images up to 10 MB stored as blobs in IndexedDB,
  image thumbnails, download, delete.
- Reminders: per-note datetime; browser notification while the app is
  open (no push server exists yet — stated honestly in the UI scope).
- Import `.md` / `.txt` / A1 backup `.json`; export note as
  `.md` / `.txt` / `.html`; full backup JSON including attachments
  (base64) and restore with id remapping on conflict.
- A1 AI help, only when tapped: summarize / improve / expand / translate /
  extract tasks / ideas for the open note, and "Ask My Notes" which
  retrieves matching notes locally first, sends only those excerpts, and
  shows the source list. Results are previewed; the user chooses
  append / replace / copy. If the AI backend is unreachable (offline or
  Pages-only hosting), manual notes keep working and the error says so.
- Related notes + backlinks from `[[links]]`, shared tags and titles.

## Explicitly NOT in this milestone (needs later phases, not faked)
- Cross-device sync, sharing/collaboration, multi-user/tenant isolation,
  RLS: blocked on real authentication (Better Auth roadmap in README).
  Notes are on-device until then; backup/restore is the transfer path.
- Semantic (embedding) search, OCR/document text extraction, audio
  transcription, knowledge-graph visualization, E2EE / note lock:
  each needs its own design + verification milestone. No placeholder
  buttons for these are shown in the UI.

## Tests
- `tests/note-core.test.mjs`: calculation (incl. Burmese digits, named
  values, totals, percent), prose-with-equals safety, tasks, links,
  search ranking, related notes, number formatting.
- Existing calculator/request-body/session-cookie tests still run.
- Live device test (phone + desktop) still required after deploy,
  especially: editor keyboard behaviour, Enter-to-insert-answer,
  IndexedDB persistence after refresh, attachment download.

## Editor revision (user device-test feedback, 2026-12-16)
- Replaced the markdown textarea with a block (WYSIWYG) editor: styled
  headings/bullets/numbered lists/checklists/quotes, no visible `##`/`-`
  symbols; templates render as fillable premium blocks. Markdown remains
  the storage format.
- Enter continues bullet/numbered/checklist (auto 1. 2. 3. renumbering),
  empty item exits the list, Enter splits a block at the cursor,
  Backspace at block start converts/merges.
- Calculation answers update live when the expression is edited
  (`12+3= 15` → `12+3+5= 20`); result chip + Enter inserts the answer.
- UI: compact editor header (no overflow/wrap), always-visible sticky
  formatting toolbar, custom-styled selects, reminder pill (native picker
  hidden behind it), in-app modal instead of browser prompt/confirm,
  single faint placeholder "ဒီမှာရေးလိုက်ပါ…" with no example text.

## Sheet tables: accounting + HR (2026-12-16, user feedback)
- Ledger data entry redesigned Notion-simple: one calm table row per entry
  (description + amount lead; date + type pill below on phone, single grid
  row with column headers on desktop), type is one pill with a small menu
  instead of five chips per card, "+ အသစ်ထည့်မယ်" bottom row, Enter in
  amount adds the next row. Storage format unchanged (```ledger fence),
  so PR #53 notes open as before; totals/balance/copy TSV/CSV unchanged.
- HR block (```hr fence): attendance rows (date, employee, clock in/out,
  break minutes, note) with worked/regular/overtime hours auto-calculated
  (overnight shifts handled), salary per employee (monthly divided by
  workdays / daily prorated / hourly, overtime multiplier, standard hours
  — all editable in "တွက်နည်း"), per-employee days/hours/pay summary,
  copy TSV + CSV. On-device in the note, like the ledger.
- Insert without templates: toolbar 🧾 စာရင်း / 👥 HR buttons, or type
  /စာရင်း, /ဝန်ထမ်း (or /ledger, /hr) on its own line in the sheet.
- A1 AI help gained 🧾 စာရင်းထုတ် / 👥 HR ထုတ်: the model is asked for
  exactly the fenced ledger/hr format, the reply is validated with
  extractLedgerBlock/extractHrBlock, and only a well-formed table is
  inserted into the note — raw AI prose/symbols never land in the sheet.
  Offline/Pages-only hosting keeps manual entry working, error stated.
