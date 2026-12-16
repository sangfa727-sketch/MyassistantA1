// Pure, testable logic for the A1 Note workspace.
// No DOM, no storage, no network here: the UI layer owns those.

import { calculateArithmeticExpression } from "./calculator.mjs";

const MYANMAR_DIGITS = "၀၁၂၃၄၅၆၇၈၉";

export function normalizeDigits(text) {
  return String(text ?? "").replace(/[၀-၉]/g, (d) => String(MYANMAR_DIGITS.indexOf(d)));
}

export function formatNumber(value) {
  if (!Number.isFinite(value)) return "";
  const rounded = Math.round(value * 1e10) / 1e10;
  const [int, frac] = String(rounded).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${grouped}.${frac}` : grouped;
}

// --- Tap-to-select numbers in the note sheet ---------------------------
// The sheet is prose, not a spreadsheet grid, but numbers inside the
// prose can be tapped, multi-selected, and combined with + − × ÷.
// A token is ASCII or Burmese digits with optional thousands commas
// and one decimal part ("1,000", "၅၀၀၀", "12.5"). A leading minus is
// part of the token only when it clearly signs the number (start of
// text or after space/bracket), so "5-3" stays two numbers.
const NUMBER_TOKEN_RE =
  /(?<![\d၀-၉.,])(-)?([\d၀-၉][\d၀-၉,]*(?:\.[\d၀-၉]+)?|\.[\d၀-၉]+)/g;

export function parseNumberToken(raw) {
  const cleaned = normalizeDigits(String(raw ?? "")).replace(/,/g, "").trim();
  if (!cleaned || cleaned === "-" || cleaned === ".") return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Find every number token in plain text: [{ start, end, text, value }]. */
export function findNumberTokens(text) {
  const source = String(text ?? "");
  const tokens = [];
  for (const match of source.matchAll(NUMBER_TOKEN_RE)) {
    let raw = match[0];
    let start = match.index;
    // A minus glued to a word ("well-5") is punctuation, not a sign.
    if (match[1] && start > 0 && !/[\s(=:]/.test(source[start - 1])) {
      raw = raw.slice(1);
      start += 1;
    }
    // Trailing commas are sentence punctuation, not thousands separators.
    const trimmed = raw.replace(/,+$/, "");
    if (!trimmed) continue;
    const value = parseNumberToken(trimmed);
    if (value === null) continue;
    tokens.push({ start, end: start + trimmed.length, text: trimmed, value });
  }
  return tokens;
}

/**
 * Combine selected numbers left-to-right with one operator.
 * Returns { ok: true, value, display } or { ok: false, error } —
 * division by zero never produces an answer to insert.
 */
export function computeNumberSelection(values, op) {
  const nums = (values || []).filter((v) => Number.isFinite(v));
  if (nums.length < 2) return { ok: false, error: "need-more" };
  let result = nums[0];
  for (const next of nums.slice(1)) {
    if (op === "+") result += next;
    else if (op === "-") result -= next;
    else if (op === "×" || op === "*") result *= next;
    else if (op === "÷" || op === "/") {
      if (next === 0) return { ok: false, error: "divide-by-zero" };
      result /= next;
    } else return { ok: false, error: "unknown-op" };
  }
  if (!Number.isFinite(result)) return { ok: false, error: "not-finite" };
  return { ok: true, value: result, display: formatNumber(result) };
}

/**
 * Ranges to delete when the user deletes selected numbers from prose.
 * Each token range grows by one neighbouring space so no double space
 * or leading/trailing space is left behind:
 *   "ဆန် 5000 ဆီ" delete 5000 -> "ဆန် ဆီ"
 *   "5000 ဆီ"    delete 5000 -> "ဆီ"
 *   "ဆန် 5000"   delete 5000 -> "ဆန်"
 * Returned ranges are sorted descending by start, so applying them
 * one by one never shifts the offsets of the ranges still to come.
 * Overlapping expansions (adjacent numbers) are merged.
 */
export function numberDeleteRanges(text, tokens) {
  const source = String(text ?? "");
  const ranges = (tokens || [])
    .filter((t) => t && t.end > t.start)
    .map((t) => {
      let { start, end } = t;
      const before = start > 0 ? source[start - 1] : "";
      const after = end < source.length ? source[end] : "";
      if (after === " " && (before === " " || start === 0)) end += 1;
      else if (before === " " && (after === "" || /[).,;:!?။]/.test(after))) start -= 1;
      return { start, end };
    })
    .sort((a, b) => a.start - b.start);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged.sort((a, b) => b.start - a.start);
}

// Turn a human expression into one the safe calculator accepts.
// Supports Burmese digits, × ÷ −, thousands commas, postfix percent
// (10% -> 0.1 when it is not a modulo), and named values from earlier
// lines of the same note (rent = 500000, then rent*2=).
function prepareExpression(raw, variables) {
  let expr = normalizeDigits(raw)
    .replace(/[×xX](?=[\d\s(])/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/(\d),(?=\d)/g, "$1")
    .trim();
  // Postfix percent: "200+10%=" or "50%=" -> percent of one.
  // "10%3" stays modulo because a digit follows the %.
  expr = expr.replace(/(\d+(?:\.\d+)?)%(?![\d(])/g, "($1/100)");
  // Named values, longest name first so "rent_total" wins over "rent".
  const names = Object.keys(variables || {}).sort((a, b) => b.length - a.length);
  for (const name of names) {
    const safe = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expr = expr.replace(new RegExp(`(^|[^\\w])${safe}(?![\\w])`, "g"), `$1(${variables[name]})`);
  }
  return expr;
}

const TOTAL_WORDS = ["total", "sum", "စုစုပေါင်း", "ပေါင်း"];

/**
 * Evaluate every calculable line of a note.
 * A line calculates when it ends with "=" (12-5=), starts with "="
 * (=12-5), assigns a value (rent = 500000), or asks for a total
 * (total= sums the results above it).
 * Returns [{ line, expression, value, display }] with 0-based line index.
 */
export function evaluateNoteCalculations(content) {
  const lines = String(content ?? "").split("\n");
  const variables = {};
  const results = [];
  let runningTotal = 0;
  let hasResult = false;

  lines.forEach((rawLine, line) => {
    const text = rawLine.trim();
    if (!text) return;

    const assign = text.match(/^([\p{L}_][\p{L}\p{N}_ ]{0,40}?)\s*=\s*(.+)$/u);
    const endsWithEq = /=\s*$/.test(text) && !/==/.test(text);
    const startsWithEq = /^=/.test(text);

    try {
      if (endsWithEq) {
        const exprRaw = text.replace(/=\s*$/, "").trim();
        if (!exprRaw) return;
        const lower = exprRaw.toLowerCase();
        if (TOTAL_WORDS.includes(lower)) {
          if (!hasResult) return;
          results.push({ line, expression: exprRaw, value: runningTotal, display: formatNumber(runningTotal), isTotal: true });
          return;
        }
        // "rent =" with nothing after the name is not a calculation.
        if (/^[\p{L}_][\p{L}\p{N}_ ]*$/u.test(exprRaw) && !(exprRaw in variables)) return;
        const value = calculateArithmeticExpression(prepareExpression(exprRaw, variables));
        results.push({ line, expression: exprRaw, value, display: formatNumber(value) });
        runningTotal += value;
        hasResult = true;
        return;
      }
      if (startsWithEq) {
        const exprRaw = text.slice(1).trim();
        if (!exprRaw || /=$/.test(exprRaw)) return;
        const value = calculateArithmeticExpression(prepareExpression(exprRaw, variables));
        results.push({ line, expression: exprRaw, value, display: formatNumber(value) });
        runningTotal += value;
        hasResult = true;
        return;
      }
      // Already-answered line, possibly edited afterwards:
      // "12+3= 15" -> user changes it to "12+3+5= 15" and the
      // answer must follow the new expression, not stay stale.
      const answered = text.match(/^(.+?)=\s*(-?[\d,]+(?:\.\d+)?)\s*$/);
      if (answered && /[\d)]/.test(answered[1]) && !/^[\p{L}_][\p{L}\p{N}_ ]*$/u.test(answered[1].trim())) {
        const exprRaw = answered[1].trim();
        const value = calculateArithmeticExpression(prepareExpression(exprRaw, variables));
        const written = Number(normalizeDigits(answered[2]).replace(/,/g, ""));
        results.push({
          line, expression: exprRaw, value, display: formatNumber(value),
          answered: true, stale: Math.abs(written - value) > 1e-9,
        });
        runningTotal += value;
        hasResult = true;
        return;
      }
      if (assign) {
        const name = assign[1].trim();
        // Only treat it as a value when the right side is arithmetic,
        // so ordinary prose like "name = Aung" stays prose.
        const value = calculateArithmeticExpression(prepareExpression(assign[2], variables));
        variables[name] = value;
        results.push({ line, expression: text, value, display: formatNumber(value), variable: name });
      }
    } catch {
      // Not arithmetic: leave the line as plain text.
    }
  });

  return results;
}

/** Result for one line (the line the cursor is on), or null. */
export function calculationForLine(content, lineIndex) {
  return evaluateNoteCalculations(content).find((r) => r.line === lineIndex) || null;
}

export function extractTasks(content) {
  const tasks = [];
  String(content ?? "").split("\n").forEach((raw, line) => {
    const m = raw.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.+)$/);
    if (m) tasks.push({ line, done: m[1].toLowerCase() === "x", title: m[2].trim() });
  });
  return tasks;
}

export function toggleTaskLine(content, lineIndex) {
  const lines = String(content ?? "").split("\n");
  const raw = lines[lineIndex];
  if (raw === undefined) return content;
  lines[lineIndex] = /\[x\]/i.test(raw) ? raw.replace(/\[(x|X)\]/, "[ ]") : raw.replace(/\[ \]/, "[x]");
  return lines.join("\n");
}

export function extractInternalLinks(content) {
  const links = [];
  const re = /\[\[([^\]]{1,120})\]\]/g;
  let m;
  while ((m = re.exec(String(content ?? "")))) {
    const title = m[1].trim();
    if (title && !links.includes(title)) links.push(title);
  }
  return links;
}

export function wordCount(content) {
  const text = String(content ?? "").trim();
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

export function readingMinutes(content) {
  return Math.max(1, Math.round(wordCount(content) / 180));
}

export function noteTitleFromContent(content, fallback = "Untitled note") {
  const first = String(content ?? "")
    .split("\n")
    .map((l) => l.replace(/^#+\s*/, "").replace(/[-*]\s+\[[ xX]\]\s*/, "").trim())
    .find(Boolean);
  return (first || fallback).slice(0, 80);
}

function tokens(text) {
  return normalizeDigits(String(text ?? "").toLowerCase())
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1);
}

/**
 * Rank notes for a query. Title matches weigh most, then tags/category,
 * then content. Returns [{ note, score, snippet }] best first.
 * This is local keyword retrieval; it never invents matches.
 */
export function searchNotes(notes, query, categoryNameById = {}) {
  const q = normalizeDigits(String(query ?? "").trim().toLowerCase());
  if (!q) return notes.map((note) => ({ note, score: 0, snippet: "" }));
  const terms = tokens(q);
  const scored = [];
  for (const note of notes) {
    const title = normalizeDigits((note.title || "").toLowerCase());
    const body = normalizeDigits((note.content || "").toLowerCase());
    const tags = (note.tags || []).join(" ").toLowerCase();
    const category = (categoryNameById[note.categoryId] || "").toLowerCase();
    let score = 0;
    if (title.includes(q)) score += 40;
    if (body.includes(q)) score += 12;
    for (const term of terms) {
      if (title.includes(term)) score += 10;
      if (tags.includes(term)) score += 8;
      if (category.includes(term)) score += 6;
      if (body.includes(term)) score += 3;
    }
    if (score === 0) continue;
    const at = body.indexOf(terms[0] || q);
    const snippet =
      at >= 0
        ? (note.content || "").slice(Math.max(0, at - 40), at + 90).replace(/\s+/g, " ").trim()
        : (note.content || "").slice(0, 110).replace(/\s+/g, " ").trim();
    scored.push({ note, score, snippet });
  }
  return scored.sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt);
}

/** Notes related by shared tags, internal links, or shared title words. */
export function relatedNotes(note, notes, limit = 5) {
  if (!note) return [];
  const links = extractInternalLinks(note.content).map((t) => t.toLowerCase());
  const titleWords = new Set(tokens(note.title));
  return notes
    .filter((n) => n.id !== note.id && !n.trashedAt)
    .map((n) => {
      let score = 0;
      if (links.includes((n.title || "").toLowerCase())) score += 50;
      if (extractInternalLinks(n.content).some((t) => t.toLowerCase() === (note.title || "").toLowerCase())) score += 50;
      for (const tag of n.tags || []) if ((note.tags || []).includes(tag)) score += 10;
      if (n.categoryId && n.categoryId === note.categoryId) score += 2;
      for (const w of tokens(n.title)) if (titleWords.has(w)) score += 4;
      return { note: n, score };
    })
    .filter((r) => r.score > 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.note);
}

export function backlinksFor(note, notes) {
  if (!note?.title) return [];
  const target = note.title.toLowerCase();
  return notes.filter(
    (n) => n.id !== note.id && !n.trashedAt && extractInternalLinks(n.content).some((t) => t.toLowerCase() === target)
  );
}

export const NOTE_TEMPLATES = [
  { id: "blank", icon: "📝", name: "Blank", nameMy: "အလွတ်", title: "", content: "" },
  {
    id: "daily", icon: "📔", name: "Daily Journal", nameMy: "နေ့စဉ်မှတ်တမ်း",
    title: "Daily Journal",
    content: "## ဒီနေ့ အရေးကြီးဆုံးအရာ\n- \n\n## လုပ်စရာများ\n- [ ] \n- [ ] \n\n## ကျေးဇူးတင်စရာ\n- \n\n## မနက်ဖြန်အတွက်\n- ",
  },
  {
    id: "meeting", icon: "🤝", name: "Meeting Notes", nameMy: "အစည်းအဝေး",
    title: "Meeting Notes",
    content: "## ပါဝင်သူများ\n- \n\n## ဆွေးနွေးချက်များ\n- \n\n## ဆုံးဖြတ်ချက်များ\n- \n\n## လုပ်ဆောင်ရန်\n- [ ] ",
  },
  {
    id: "business", icon: "💼", name: "Business Strategy", nameMy: "စီးပွားရေး",
    title: "Business Strategy",
    content: "## ရည်မှန်းချက်\n\n## လက်ရှိအခြေအနေ\n\n## အစီအစဉ်\n- [ ] \n\n## ကုန်ကျစရိတ် ခန့်မှန်း\nitem1 = 0\nitem2 = 0\ntotal=",
  },
  {
    id: "project", icon: "🚀", name: "Project Plan", nameMy: "ပရောဂျက်",
    title: "Project Plan",
    content: "## ရည်ရွယ်ချက်\n\n## အဆင့်များ\n- [ ] \n- [ ] \n- [ ] \n\n## မှတ်ချက်များ\n",
  },
  {
    id: "finance", icon: "🧮", name: "Money / Finance", nameMy: "ငွေကြေး",
    title: "Money Notes",
    content: "## ဝင်ငွေ\nsalary = 0\n\n## အသုံးစရိတ်\nrent = 0\nfood = 0\n\n## တွက်ချက်မှု\nsalary-rent-food=",
  },
  {
    id: "accounting", icon: "🧾", name: "Accounting Ledger", nameMy: "စာရင်းဇယား",
    title: "စာရင်းဇယား",
    content: "```ledger\n@opening|0\n```",
  },
  {
    id: "hr", icon: "👥", name: "HR Attendance & Salary", nameMy: "ဝန်ထမ်းစာရင်း",
    title: "ဝန်ထမ်းစာရင်း",
    content: "```hr\n@standard|8\n@otrate|1.5\n@workdays|26\n```",
  },
  {
    id: "learning", icon: "📚", name: "Learning Notes", nameMy: "သင်ယူမှု",
    title: "Learning Notes",
    content: "## အဓိကအချက်များ\n- \n\n## ဥပမာများ\n- \n\n## ပြန်လည်သုံးသပ်ရန်\n- [ ] ",
  },
  {
    id: "idea", icon: "💡", name: "Idea Collection", nameMy: "အကြံဉာဏ်",
    title: "Ideas",
    content: "## အကြံဉာဏ်များ\n- \n- \n- \n\n## အကောင်းဆုံးတစ်ခု\n",
  },
  {
    id: "weekly", icon: "🗓️", name: "Weekly Review", nameMy: "အပတ်စဉ်သုံးသပ်",
    title: "Weekly Review",
    content: "## ဒီအပတ် ပြီးမြောက်ခဲ့တာ\n- \n\n## မပြီးသေးတာ\n- [ ] \n\n## နောက်အပတ် အဓိက ၃ ခု\n1. \n2. \n3. ",
  },
  {
    id: "research", icon: "🔎", name: "Research", nameMy: "သုတေသန",
    title: "Research Notes",
    content: "## မေးခွန်း\n\n## တွေ့ရှိချက်များ\n- \n\n## အရင်းအမြစ်များ\n- \n\n## ကောက်ချက်\n",
  },
];

export const DEFAULT_CATEGORIES = [
  { id: "cat-quick", name: "Quick Notes", nameMy: "အမြန်မှတ်စု", icon: "⚡", color: "#f59e0b", parentId: null },
  { id: "cat-personal", name: "Personal", nameMy: "ကိုယ်ပိုင်", icon: "🌿", color: "#22c55e", parentId: null },
  { id: "cat-business", name: "Business", nameMy: "စီးပွားရေး", icon: "💼", color: "#3b82f6", parentId: null },
  { id: "cat-learning", name: "Learning", nameMy: "သင်ယူမှု", icon: "📚", color: "#a855f7", parentId: null },
  { id: "cat-projects", name: "Projects", nameMy: "ပရောဂျက်", icon: "🚀", color: "#ec4899", parentId: null },
  { id: "cat-journal", name: "Journal", nameMy: "နေ့စဉ်မှတ်တမ်း", icon: "📔", color: "#14b8a6", parentId: null },
];

// ---- Accounting ledger (stored inside the note as a fenced block) ----
// Storage stays human-readable and searchable:
//   ```ledger
//   @opening|100000
//   2026-12-16|sale|ဆန်ရောင်း|250000
//   2026-12-16|expense|မီးဖိုး|30000
//   ```
// The editor renders it as fillable rows; users never see the fence.
export const LEDGER_TYPES = [
  { id: "income", labelMy: "ဝင်ငွေ", direction: 1 },
  { id: "out", labelMy: "ထွက်ငွေ", direction: -1 },
  { id: "purchase", labelMy: "အဝယ်", direction: -1 },
  { id: "sale", labelMy: "အရောင်း", direction: 1 },
  { id: "expense", labelMy: "အသုံးစရိတ်", direction: -1 },
];
const LEDGER_TYPE_BY_ID = Object.fromEntries(LEDGER_TYPES.map((t) => [t.id, t]));

export function ledgerToday(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function parseLedgerAmount(value) {
  const cleaned = normalizeDigits(String(value ?? "")).replace(/,/g, "").trim();
  if (!cleaned) return 0;
  const amount = Number(cleaned);
  return Number.isFinite(amount) ? amount : 0;
}

function cleanLedgerField(value) {
  return String(value ?? "").replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim();
}

export function parseLedger(text) {
  let openingBalance = 0;
  const entries = [];
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("@opening|")) {
      openingBalance = parseLedgerAmount(line.slice("@opening|".length));
      continue;
    }
    const parts = line.split("|");
    if (parts.length < 4) continue;
    const [date, type, ...rest] = parts;
    const amount = rest.pop();
    const description = rest.join("|").trim();
    entries.push({
      date: /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : ledgerToday(),
      type: LEDGER_TYPE_BY_ID[type.trim()] ? type.trim() : "expense",
      description,
      amount: String(amount ?? "").trim(),
    });
  }
  return { openingBalance, entries };
}

export function serializeLedger(openingBalance, entries) {
  const lines = [`@opening|${parseLedgerAmount(openingBalance)}`];
  for (const entry of entries || []) {
    const type = LEDGER_TYPE_BY_ID[entry.type] ? entry.type : "expense";
    const date = cleanLedgerField(entry.date) || ledgerToday();
    lines.push(`${date}|${type}|${cleanLedgerField(entry.description)}|${cleanLedgerField(entry.amount)}`);
  }
  return lines.join("\n");
}

export function summarizeLedger(openingBalance, entries) {
  const totals = Object.fromEntries(LEDGER_TYPES.map((t) => [t.id, 0]));
  let inflow = 0;
  let outflow = 0;
  for (const entry of entries || []) {
    const type = LEDGER_TYPE_BY_ID[entry.type] || LEDGER_TYPE_BY_ID.expense;
    const amount = parseLedgerAmount(entry.amount);
    totals[type.id] += amount;
    if (type.direction > 0) inflow += amount;
    else outflow += amount;
  }
  const opening = parseLedgerAmount(openingBalance);
  const net = inflow - outflow;
  return { totals, inflow, outflow, net, openingBalance: opening, balance: opening + net };
}

export function ledgerToTsv(openingBalance, entries) {
  const summary = summarizeLedger(openingBalance, entries);
  const rows = [["ရက်စွဲ", "အမျိုးအစား", "အကြောင်းအရာ", "ပမာဏ"]];
  for (const entry of entries || []) {
    rows.push([
      entry.date || ledgerToday(),
      (LEDGER_TYPE_BY_ID[entry.type] || LEDGER_TYPE_BY_ID.expense).labelMy,
      cleanLedgerField(entry.description),
      String(parseLedgerAmount(entry.amount)),
    ]);
  }
  rows.push([]);
  for (const type of LEDGER_TYPES) rows.push(["", type.labelMy, "စုစုပေါင်း", String(summary.totals[type.id])]);
  rows.push(["", "အစလက်ကျန်", "", String(summary.openingBalance)]);
  rows.push(["", "ဝင်ငွေစုစုပေါင်း", "", String(summary.inflow)]);
  rows.push(["", "ထွက်ငွေစုစုပေါင်း", "", String(summary.outflow)]);
  rows.push(["", "လက်ကျန်", "", String(summary.balance)]);
  return rows.map((row) => row.join("\t")).join("\n");
}

export function ledgerToCsv(openingBalance, entries) {
  const quote = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  return ledgerToTsv(openingBalance, entries)
    .split("\n")
    .map((line) => line.split("\t").map(quote).join(","))
    .join("\n");
}

/** Forgiving date entry: 20261216 / 16/12/2026 / 16-12-2026 -> ISO. */
export function normalizeDateInput(value) {
  const raw = normalizeDigits(String(value ?? "")).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  let m = raw.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = raw.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (m) return `${new Date().getFullYear()}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return raw;
}

/** Forgiving time entry: 9 / 930 / 9:5 / 17.30 -> HH:MM (24h). */
export function normalizeTimeInput(value) {
  const raw = normalizeDigits(String(value ?? "")).trim().replace(".", ":");
  if (!raw) return "";
  let m = raw.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) m = raw.match(/^(\d{1,2})(\d{2})$/);
  if (!m && /^\d{1,2}$/.test(raw)) m = [raw, raw, "0"];
  if (!m) return raw;
  const hour = Math.min(23, Number(m[1]));
  const minute = Math.min(59, Number(m[2]));
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function timeToMinutes(value) {
  const normalized = normalizeTimeInput(value);
  const m = normalized.match(/^(\d{2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Pull a valid ```ledger block out of free text (e.g. an AI reply) and
 * return it normalized, or null when there is no usable entry. This is
 * what lets A1 write accounting tables straight into the note sheet.
 */
export function extractLedgerBlock(text) {
  const match = String(text ?? "").match(/```ledger\s*\n([\s\S]*?)```/);
  if (!match) return null;
  const parsed = parseLedger(match[1]);
  if (!parsed.entries.length) return null;
  return serializeLedger(parsed.openingBalance, parsed.entries);
}

// ---- HR attendance & salary (fenced block inside the note) ----
// Human-readable storage the editor renders as a simple table, and A1
// can write in the same format when asked to fill attendance/salary:
//   ```hr
//   @standard|8          standard hours per day
//   @otrate|1.5          overtime multiplier
//   @workdays|26         paid days a monthly salary is divided by
//   @salary|အောင်အောင်|daily|20000
//   @salary|မေမေ|monthly|600000
//   2026-12-16|အောင်အောင်|09:00|17:30|30|
//   2026-12-17|အောင်အောင်||||နေမကောင်း|absent
//   ```
// Entry line: date|name|clock-in|clock-out|break-minutes|note?
// An absent day appends one extra field: ...|note|absent. Present
// lines stay exactly as before, so older notes open unchanged.
// Pay modes: monthly = တစ်လစာ (full month minus absent days),
// daily = တစ်ရက် လုပ်အားခ (present days × rate), hourly = တစ်နာရီကြေး
// (worked hours × rate). Overtime is added on top in every mode.
export const HR_SALARY_MODES = [
  { id: "monthly", labelMy: "လစာ", unitMy: "တစ်လ" },
  { id: "daily", labelMy: "နေ့စာ", unitMy: "တစ်ရက်" },
  { id: "hourly", labelMy: "နာရီကြေး", unitMy: "တစ်နာရီ" },
];
const HR_MODE_BY_ID = Object.fromEntries(HR_SALARY_MODES.map((m) => [m.id, m]));

export function parseHr(text) {
  const settings = { standardHours: 8, overtimeRate: 1.5, workDays: 26 };
  const salaries = [];
  const entries = [];
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("@standard|")) {
      const v = parseLedgerAmount(line.slice("@standard|".length));
      if (v > 0 && v <= 24) settings.standardHours = v;
      continue;
    }
    if (line.startsWith("@otrate|")) {
      const v = parseLedgerAmount(line.slice("@otrate|".length));
      if (v > 0 && v <= 5) settings.overtimeRate = v;
      continue;
    }
    if (line.startsWith("@workdays|")) {
      const v = parseLedgerAmount(line.slice("@workdays|".length));
      if (v > 0 && v <= 31) settings.workDays = v;
      continue;
    }
    if (line.startsWith("@salary|")) {
      const [, name, mode, amount] = line.split("|");
      const cleanName = cleanLedgerField(name);
      if (!cleanName) continue;
      salaries.push({
        name: cleanName,
        mode: HR_MODE_BY_ID[(mode || "").trim()] ? mode.trim() : "daily",
        amount: String(amount ?? "").trim(),
      });
      continue;
    }
    const parts = line.split("|");
    if (parts.length < 3) continue;
    const [date, name, clockIn, clockOut, breakMinutes, ...rest] = parts;
    const cleanName = cleanLedgerField(name);
    if (!cleanName) continue;
    // Absent day: trailing |absent field, or the word absent/ပျက်ကွက်
    // written where the clock-in time would be (forgiving for AI text).
    let status = "present";
    let noteParts = rest;
    if (rest.length >= 1 && parts.length >= 7 && rest[rest.length - 1].trim().toLowerCase() === "absent") {
      status = "absent";
      noteParts = rest.slice(0, -1);
    }
    const inRaw = String(clockIn ?? "").trim();
    if (inRaw.toLowerCase() === "absent" || inRaw === "ပျက်ကွက်") status = "absent";
    entries.push({
      date: /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : ledgerToday(),
      name: cleanName,
      // Times are kept even on an absent day so toggling back to
      // present in the editor does not lose them; hours ignore them.
      clockIn: inRaw.toLowerCase() === "absent" || inRaw === "ပျက်ကွက်" ? "" : normalizeTimeInput(clockIn),
      clockOut: normalizeTimeInput(clockOut),
      breakMinutes: String(breakMinutes ?? "").trim(),
      note: noteParts.join("|").trim(),
      status,
    });
  }
  return { settings, salaries, entries };
}

export function serializeHr(settings, salaries, entries) {
  const lines = [
    `@standard|${parseLedgerAmount(settings?.standardHours) || 8}`,
    `@otrate|${parseLedgerAmount(settings?.overtimeRate) || 1.5}`,
    `@workdays|${parseLedgerAmount(settings?.workDays) || 26}`,
  ];
  for (const salary of salaries || []) {
    const name = cleanLedgerField(salary.name);
    if (!name) continue;
    const mode = HR_MODE_BY_ID[salary.mode] ? salary.mode : "daily";
    lines.push(`@salary|${name}|${mode}|${cleanLedgerField(salary.amount)}`);
  }
  for (const entry of entries || []) {
    const date = cleanLedgerField(entry.date) || ledgerToday();
    const base = `${date}|${cleanLedgerField(entry.name)}|${normalizeTimeInput(entry.clockIn)}|${normalizeTimeInput(entry.clockOut)}|${cleanLedgerField(entry.breakMinutes)}|${cleanLedgerField(entry.note)}`;
    lines.push(entry.status === "absent" ? `${base}|absent` : base);
  }
  return lines.join("\n");
}

/** Worked / regular / overtime hours for one attendance entry. */
export function hrEntryHours(entry, standardHours = 8) {
  if (entry?.status === "absent") return { worked: 0, regular: 0, overtime: 0, complete: true, absent: true };
  const start = timeToMinutes(entry?.clockIn);
  const end = timeToMinutes(entry?.clockOut);
  if (start === null || end === null) return { worked: 0, regular: 0, overtime: 0, complete: false };
  let span = end - start;
  if (span < 0) span += 24 * 60; // night shift crossing midnight
  const breakMinutes = Math.max(0, parseLedgerAmount(entry.breakMinutes));
  const worked = Math.max(0, span - breakMinutes) / 60;
  const standard = parseLedgerAmount(standardHours) || 8;
  return {
    worked,
    regular: Math.min(worked, standard),
    overtime: Math.max(0, worked - standard),
    complete: true,
  };
}

export function summarizeHr(settings, salaries, entries) {
  const standard = parseLedgerAmount(settings?.standardHours) || 8;
  const overtimeRate = parseLedgerAmount(settings?.overtimeRate) || 1.5;
  const workDays = parseLedgerAmount(settings?.workDays) || 26;
  const salaryByName = new Map((salaries || []).map((s) => [cleanLedgerField(s.name), s]));
  const byEmployee = new Map();
  const ensure = (name) => {
    if (!byEmployee.has(name)) {
      byEmployee.set(name, {
        name,
        presentDates: new Set(),
        absentDates: new Set(),
        workedHours: 0,
        regularHours: 0,
        overtimeHours: 0,
        incomplete: 0,
      });
    }
    return byEmployee.get(name);
  };
  for (const salary of salaries || []) ensure(cleanLedgerField(salary.name));
  for (const entry of entries || []) {
    const name = cleanLedgerField(entry.name);
    if (!name) continue;
    const row = ensure(name);
    if (entry.status === "absent") {
      row.absentDates.add(entry.date);
      continue;
    }
    const hours = hrEntryHours(entry, standard);
    if (!hours.complete) row.incomplete += 1;
    else if (hours.worked > 0) row.presentDates.add(entry.date);
    row.workedHours += hours.worked;
    row.regularHours += hours.regular;
    row.overtimeHours += hours.overtime;
  }
  const employees = [...byEmployee.values()]
    .filter((row) => row.name)
    .map((row) => {
      const salary = salaryByName.get(row.name) || { mode: "daily", amount: "" };
      const mode = HR_MODE_BY_ID[salary.mode] ? salary.mode : "daily";
      const rate = parseLedgerAmount(salary.amount);
      const days = row.presentDates.size;
      // A date marked both present and absent counts as present.
      const absentDays = [...row.absentDates].filter((d) => !row.presentDates.has(d)).length;
      const hasRecords = days > 0 || absentDays > 0 || row.workedHours > 0;
      // Plain-language pay rules, one per mode; OT always on top:
      //   monthly လစာ (တစ်လ)   full month − absent days, + OT
      //   daily   နေ့စာ (တစ်ရက်) present days × rate, + OT
      //   hourly  နာရီကြေး        worked hours × rate, OT at OT ဆ
      let pay = 0;
      if (hasRecords && rate > 0) {
        if (mode === "monthly") {
          const perDay = rate / workDays;
          pay = Math.max(0, rate - absentDays * perDay)
            + row.overtimeHours * (perDay / standard) * overtimeRate;
        } else if (mode === "daily") {
          pay = days * rate + row.overtimeHours * (rate / standard) * overtimeRate;
        } else {
          pay = row.regularHours * rate + row.overtimeHours * rate * overtimeRate;
        }
      }
      return {
        name: row.name,
        days,
        absentDays,
        workedHours: row.workedHours,
        regularHours: row.regularHours,
        overtimeHours: row.overtimeHours,
        incomplete: row.incomplete,
        mode,
        rate,
        pay,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    employees,
    totalHours: employees.reduce((sum, e) => sum + e.workedHours, 0),
    totalOvertimeHours: employees.reduce((sum, e) => sum + e.overtimeHours, 0),
    totalAbsentDays: employees.reduce((sum, e) => sum + e.absentDays, 0),
    totalPay: employees.reduce((sum, e) => sum + e.pay, 0),
    settings: { standardHours: standard, overtimeRate, workDays },
  };
}

export function formatHours(value) {
  if (!Number.isFinite(value) || value === 0) return "0";
  return formatNumber(Math.round(value * 100) / 100);
}

export function hrToTsv(settings, salaries, entries) {
  const summary = summarizeHr(settings, salaries, entries);
  const rows = [["ရက်စွဲ", "ဝန်ထမ်း", "အခြေအနေ", "အလုပ်ဝင်", "အလုပ်ထွက်", "နားချိန် (မိနစ်)", "အလုပ်လုပ်ချိန် (နာရီ)", "OT (နာရီ)", "မှတ်ချက်"]];
  for (const entry of entries || []) {
    const absent = entry.status === "absent";
    const hours = hrEntryHours(entry, summary.settings.standardHours);
    rows.push([
      entry.date || ledgerToday(),
      cleanLedgerField(entry.name),
      absent ? "ပျက်ကွက်" : "အလုပ်ဝင်",
      absent ? "" : normalizeTimeInput(entry.clockIn),
      absent ? "" : normalizeTimeInput(entry.clockOut),
      absent ? "" : String(parseLedgerAmount(entry.breakMinutes)),
      formatHours(hours.worked),
      formatHours(hours.overtime),
      cleanLedgerField(entry.note),
    ]);
  }
  rows.push([]);
  rows.push(["ဝန်ထမ်း", "လစာပုံစံ", "နှုန်း", "အလုပ်ဝင်ရက်", "ပျက်ကွက်ရက်", "နာရီစုစုပေါင်း", "OT နာရီ", "ပေးရမယ့်လစာ"]);
  for (const employee of summary.employees) {
    const mode = HR_MODE_BY_ID[employee.mode];
    rows.push([
      employee.name,
      `${mode.labelMy} (${mode.unitMy})`,
      String(employee.rate),
      String(employee.days),
      String(employee.absentDays),
      formatHours(employee.workedHours),
      formatHours(employee.overtimeHours),
      String(Math.round(employee.pay)),
    ]);
  }
  rows.push(["စုစုပေါင်း", "", "", "", String(summary.totalAbsentDays), formatHours(summary.totalHours), formatHours(summary.totalOvertimeHours), String(Math.round(summary.totalPay))]);
  return rows.map((row) => row.join("\t")).join("\n");
}

export function hrToCsv(settings, salaries, entries) {
  const quote = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  return hrToTsv(settings, salaries, entries)
    .split("\n")
    .map((line) => line.split("\t").map(quote).join(","))
    .join("\n");
}

/** Pull a valid ```hr block out of free text (e.g. an AI reply). */
export function extractHrBlock(text) {
  const match = String(text ?? "").match(/```hr\s*\n([\s\S]*?)```/);
  if (!match) return null;
  const parsed = parseHr(match[1]);
  if (!parsed.entries.length && !parsed.salaries.length) return null;
  return serializeHr(parsed.settings, parsed.salaries, parsed.entries);
}

// ---- Block model (premium editor; markdown remains storage) ----
let blockSeq = 0;
// ---- Generic table (ဇယား) -------------------------------------------
// Stored in the note as a plain markdown table — structured and
// human-readable, so the user, export and the AI all read the same
// thing. Inside a block, text is pipe-joined rows (first row = header):
//   အမည်|အသက်\nအောင်အောင်|30
// Serialized back to:
//   | အမည် | အသက် |
//   | --- | --- |
//   | အောင်အောင် | 30 |
function splitTableRow(line) {
  const raw = String(line ?? "");
  const trimmed = raw.trim();
  // Strip markdown outer pipes only when both are present; an internal
  // row of empty cells (" | ") must keep its column count.
  const t =
    trimmed.length > 1 && trimmed.startsWith("|") && trimmed.endsWith("|") && !trimmed.endsWith("\\|")
      ? trimmed.slice(1, -1)
      : raw;
  return t.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function isTableSeparator(line) {
  const t = String(line ?? "").trim();
  if (!t.includes("-")) return false;
  const cells = splitTableRow(t);
  return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell));
}

export function parseTable(text) {
  const rows = String(text ?? "")
    .split("\n")
    .filter((line) => line !== "")
    .filter((line) => !isTableSeparator(line))
    .map((line) => splitTableRow(line));
  if (!rows.length) return [["", ""], ["", ""]];
  const cols = Math.max(...rows.map((r) => r.length), 1);
  return rows.map((r) => [...r, ...Array(cols - r.length).fill("")]);
}

export function serializeTable(rows) {
  const clean = (rows && rows.length ? rows : [["", ""], ["", ""]]).map((row) =>
    row.map((cell) => String(cell ?? "").replace(/\|/g, "\\|").replace(/\n/g, " "))
  );
  const cols = Math.max(...clean.map((r) => r.length), 1);
  return clean
    .map((r) =>
      [...r, ...Array(cols - r.length).fill("")]
        .map((cell) => cell || " ")
        .join("|")
    )
    .join("\n");
}

export function tableToTsv(rows) {
  return parseTable(serializeTable(rows))
    .map((row) => row.join("\t"))
    .join("\n");
}

export function tableToCsv(rows) {
  return parseTable(serializeTable(rows))
    .map((row) =>
      row
        .map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
        .join(",")
    )
    .join("\n");
}

export function parseNoteBlocks(content) {
  const blocks = [];
  const lines = String(content ?? "").split("\n");
  let i = 0;
  const push = (type, text, extra = {}) => blocks.push({ id: `b${++blockSeq}`, type, text, ...extra });
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      const info = trimmed.slice(3).trim().toLowerCase();
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++]);
      i++;
      if (info === "table") push("table", serializeTable(parseTable(code.join("\n"))));
      else push(info === "ledger" ? "ledger" : info === "hr" ? "hr" : "code", code.join("\n"));
      continue;
    }
    if (trimmed.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const rows = [splitTableRow(line)];
      i += 2; // header + separator
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(splitTableRow(lines[i++]));
      push("table", serializeTable(rows));
      continue;
    }
    const heading = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (heading) { push(`h${heading[1].length}`, heading[2]); i++; continue; }
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) { push("divider", ""); i++; continue; }
    const check = line.match(/^\s*[-*]\s+\[( |x|X)\]\s?(.*)$/);
    if (check) { push("check", check[2], { checked: check[1].toLowerCase() === "x" }); i++; continue; }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) { push("bullet", bullet[1]); i++; continue; }
    const number = line.match(/^\s*\d+\.\s+(.*)$/);
    if (number) { push("number", number[1]); i++; continue; }
    if (trimmed.startsWith("> ")) { push("quote", trimmed.slice(2)); i++; continue; }
    push("p", line);
    i++;
  }
  if (!blocks.length) push("p", "");
  // Collapse a trailing empty paragraph created by a final newline.
  return blocks;
}

export function serializeNoteBlocks(blocks) {
  const out = [];
  let numberRun = 0;
  for (const block of blocks) {
    if (block.type !== "number") numberRun = 0;
    switch (block.type) {
      case "h1": out.push(`# ${block.text}`); break;
      case "h2": out.push(`## ${block.text}`); break;
      case "h3": out.push(`### ${block.text}`); break;
      case "bullet": out.push(`- ${block.text}`); break;
      case "number": numberRun += 1; out.push(`${numberRun}. ${block.text}`); break;
      case "check": out.push(`- [${block.checked ? "x" : " "}] ${block.text}`); break;
      case "quote": out.push(`> ${block.text}`); break;
      case "code": out.push("```\n" + block.text + "\n```"); break;
      case "ledger": out.push("```ledger\n" + block.text + "\n```"); break;
      case "hr": out.push("```hr\n" + block.text + "\n```"); break;
      case "table": {
        const rows = parseTable(block.text);
        const line = (row) => `| ${row.map((cell) => cell.replace(/\|/g, "\\|") || " ").join(" | ")} |`;
        out.push(line(rows[0]));
        out.push(`| ${rows[0].map(() => "---").join(" | ")} |`);
        for (const row of rows.slice(1)) out.push(line(row));
        break;
      }
      case "divider": out.push("---"); break;
      default: out.push(block.text);
    }
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

// ---- Reminder presets (in-app picker; no native datetime card) ----
// All values are epoch ms in local time. `now` is injectable for tests.
export function reminderAtOffset(now, dayOffset, hour, minute) {
  const d = new Date(now);
  d.setDate(d.getDate() + Math.max(0, Math.floor(dayOffset) || 0));
  d.setHours(Math.min(23, Math.max(0, Math.floor(hour) || 0)), Math.min(59, Math.max(0, Math.floor(minute) || 0)), 0, 0);
  return d.getTime();
}

export function reminderPresets(now = Date.now()) {
  const tonight = reminderAtOffset(now, 0, 20, 0);
  return [
    { id: "hour", label: "နောက် ၁ နာရီ", at: now + 60 * 60 * 1000 },
    { id: "tonight", label: tonight > now ? "ဒီည ၈:၀၀" : "မနက်ဖြန် ည ၈:၀၀", at: tonight > now ? tonight : reminderAtOffset(now, 1, 20, 0) },
    { id: "tomorrow", label: "မနက်ဖြန် မနက် ၉:၀၀", at: reminderAtOffset(now, 1, 9, 0) },
    { id: "three-days", label: "နောက် ၃ ရက် မနက် ၉:၀၀", at: reminderAtOffset(now, 3, 9, 0) },
    { id: "week", label: "နောက်အပတ် မနက် ၉:၀၀", at: reminderAtOffset(now, 7, 9, 0) },
  ];
}
