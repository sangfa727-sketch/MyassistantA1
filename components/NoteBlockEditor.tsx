'use client';

// Premium block editor for A1 Notes.
// The user sees styled blocks (headings, bullets, numbered lists,
// checklists, quotes) — never markdown symbols. Markdown remains the
// storage format, so search / calculation / export / AI keep working.
// Enter continues lists (1. 2. 3. / bullet / checklist), an empty list
// item exits the list, and calculation answers update live when the
// expression is edited (12+3= 15 -> 12+3+5= 20).

import { useEffect, useMemo, useRef, useState } from "react";
import {
  HR_SALARY_MODES,
  LEDGER_TYPES,
  computeNumberSelection,
  evaluateNoteCalculations,
  findNumberTokens,
  formatHours,
  formatNumber,
  hrEntryHours,
  hrToCsv,
  hrToTsv,
  ledgerToCsv,
  ledgerToTsv,
  ledgerToday,
  normalizeDateInput,
  normalizeTimeInput,
  numberDeleteRanges,
  parseHr,
  parseLedger,
  parseLedgerAmount,
  parseNoteBlocks,
  serializeHr,
  serializeLedger,
  serializeNoteBlocks,
  summarizeHr,
  summarizeLedger,
  type HrEntry,
  type HrSalary,
  type HrSalaryMode,
  type HrSettings,
  type LedgerEntry,
  type LedgerTypeId,
  type NoteBlock,
} from "../lib/note-core.mjs";

type Props = {
  content: string;
  onChange: (content: string) => void;
  onAttachClick: () => void;
  onVoiceClick: () => void;
  listening: boolean;
  registerInsertText: (fn: (text: string) => void) => void;
  autoFocus?: boolean;
};

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

// Inline markdown -> HTML for the editable block.
function inlineToHtml(text: string) {
  return escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/==([^=]+)==/g, "<mark>$1</mark>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\n/g, "<br>");
}

// Editable DOM -> inline markdown.
function nodeToMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  const inner = [...el.childNodes].map(nodeToMarkdown).join("");
  switch (el.tagName) {
    case "BR": return "\n";
    case "STRONG": case "B": return inner ? `**${inner}**` : "";
    case "EM": case "I": return inner ? `*${inner}*` : "";
    case "S": case "STRIKE": case "DEL": return inner ? `~~${inner}~~` : "";
    case "U": return inner ? `<u>${inner}</u>` : "";
    case "MARK": return inner ? `==${inner}==` : "";
    case "CODE": return inner ? `\`${inner}\`` : "";
    case "A": return inner;
    case "SPAN": {
      const bg = el.style.backgroundColor;
      return bg && bg !== "transparent" && inner ? `==${inner}==` : inner;
    }
    default: return inner;
  }
}

function blockMarkdown(el: HTMLElement) {
  return [...el.childNodes].map(nodeToMarkdown).join("").replace(/\n+$/, "");
}

function placeCursor(el: HTMLElement, atEnd = true) {
  el.focus();
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(!atEnd);
  sel.removeAllRanges();
  sel.addRange(range);
}

// --- Tap-a-number: select / copy / cut / combine with + − × ÷ --------
// Numbers live inside prose blocks. Offsets are in the block's rendered
// text (textContent) space; DOM edits happen in that same space and are
// then read back as markdown by syncBlockText, so storage never changes.
type NumTokenRef = { blockId: string; start: number; end: number; text: string; value: number };
const numTokenKey = (t: NumTokenRef) => `${t.blockId}:${t.start}:${t.end}`;
const isTextBlock = (b: NoteBlock) => b.type !== "ledger" && b.type !== "hr" && b.type !== "divider";

function textNodesOf(el: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    nodes.push(node as Text);
    node = walker.nextNode();
  }
  return nodes;
}

// Character offset (textContent space) of a tap point inside a block.
function offsetFromPoint(el: HTMLElement, x: number, y: number): number | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let nodeOffset = 0;
  if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      nodeOffset = range.startOffset;
    }
  } else if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      nodeOffset = pos.offset;
    }
  }
  if (!node || !el.contains(node)) return null;
  if (node.nodeType !== Node.TEXT_NODE) return null;
  let offset = 0;
  for (const textNode of textNodesOf(el)) {
    if (textNode === node) return offset + nodeOffset;
    offset += (textNode.textContent || "").length;
  }
  return null;
}

function rangeForOffsets(el: HTMLElement, start: number, end: number): Range | null {
  const nodes = textNodesOf(el);
  const range = document.createRange();
  let offset = 0;
  let startSet = false;
  for (const textNode of nodes) {
    const len = (textNode.textContent || "").length;
    if (!startSet && start <= offset + len) {
      range.setStart(textNode, Math.max(0, start - offset));
      startSet = true;
    }
    if (startSet && end <= offset + len) {
      range.setEnd(textNode, Math.max(0, end - offset));
      return range;
    }
    offset += len;
  }
  if (startSet) {
    range.setEnd(el, el.childNodes.length);
    return range;
  }
  return null;
}

function insertTextAtOffset(el: HTMLElement, offset: number, text: string) {
  if (!(el.textContent || "").trim()) el.innerHTML = "";
  const nodes = textNodesOf(el);
  let acc = 0;
  for (const textNode of nodes) {
    const len = (textNode.textContent || "").length;
    if (offset <= acc + len) {
      const at = Math.max(0, offset - acc);
      const data = textNode.textContent || "";
      textNode.textContent = data.slice(0, at) + text + data.slice(at);
      return;
    }
    acc += len;
  }
  el.appendChild(document.createTextNode(text));
}

function placeCursorAtOffset(el: HTMLElement, offset: number) {
  el.focus();
  const range = rangeForOffsets(el, offset, offset);
  const sel = window.getSelection();
  if (!range || !sel) return;
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

let localSeq = 0;
const newBlock = (type: NoteBlock["type"], text = ""): NoteBlock => ({
  id: `nb${Date.now()}-${++localSeq}`,
  type,
  text,
  ...(type === "check" ? { checked: false } : {}),
});

type LedgerRow = LedgerEntry & { rowId: string };
let ledgerRowSeq = 0;
const withRowIds = (entries: LedgerEntry[]): LedgerRow[] =>
  entries.map((entry) => ({ ...entry, rowId: `ledger-${Date.now()}-${++ledgerRowSeq}` }));

async function copySheetText(text: string, setCopied: (v: boolean) => void) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  setCopied(true);
  window.setTimeout(() => setCopied(false), 1800);
}

function downloadSheetCsv(name: string, csv: string) {
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function SheetHeadActions({
  copied,
  confirmRemove,
  setConfirmRemove,
  onCopy,
  onCsv,
  onRemove,
  removeLabel,
}: {
  copied: boolean;
  confirmRemove: boolean;
  setConfirmRemove: (v: boolean) => void;
  onCopy: () => void;
  onCsv: () => void;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <div className="note-sheet-actions">
      <button type="button" onClick={onCopy}>{copied ? "✓ Copy ပြီးပြီ" : "⧉ Copy"}</button>
      <button type="button" onClick={onCsv}>CSV</button>
      {confirmRemove ? (
        <>
          <button type="button" className="danger" onClick={onRemove}>ဖျက်မယ်</button>
          <button type="button" onClick={() => setConfirmRemove(false)}>မဖျက်ပါ</button>
        </>
      ) : (
        <button type="button" className="icon" aria-label={removeLabel} onClick={() => setConfirmRemove(true)}>×</button>
      )}
    </div>
  );
}

// Plain table inside the note sheet — no card chrome at all: a quiet
// title line, hairline rows you tap to edit, "+ ကြောင်းထည့်" at the
// bottom, and the balance as one line under the table. It should feel
// like part of the note, not a separate app card.
function LedgerBlock({ text, onChange, onRemove }: { text: string; onChange: (text: string) => void; onRemove: () => void }) {
  const initial = parseLedger(text);
  const [opening, setOpening] = useState(String(initial.openingBalance || ""));
  const [rows, setRows] = useState<LedgerRow[]>(() => withRowIds(initial.entries));
  const [copied, setCopied] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
  const [openTypeRowId, setOpenTypeRowId] = useState<string | null>(null);
  const descRefs = useRef(new Map<string, HTMLInputElement>());
  const amountRefs = useRef(new Map<string, HTMLInputElement>());
  const lastEmitted = useRef(text);
  const summary = summarizeLedger(opening, rows);

  useEffect(() => {
    if (text === lastEmitted.current) return;
    const parsed = parseLedger(text);
    lastEmitted.current = text;
    setOpening(String(parsed.openingBalance || ""));
    setRows(withRowIds(parsed.entries));
  }, [text]);

  function update(nextOpening: string, nextRows: LedgerRow[]) {
    setOpening(nextOpening);
    setRows(nextRows);
    const serialized = serializeLedger(nextOpening, nextRows);
    lastEmitted.current = serialized;
    onChange(serialized);
  }

  function patchRow(rowId: string, patch: Partial<LedgerEntry>) {
    update(opening, rows.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));
  }

  function addRow() {
    const row: LedgerRow = {
      rowId: `ledger-${Date.now()}-${++ledgerRowSeq}`,
      date: rows[rows.length - 1]?.date || ledgerToday(),
      type: rows[rows.length - 1]?.type || "expense",
      description: "",
      amount: "",
    };
    update(opening, [...rows, row]);
    setFocusRowId(row.rowId);
  }

  return (
    <section className="note-sheet ledger" aria-label="စာရင်းဇယား">
      <header className="note-sheet-head">
        <strong>🧾 စာရင်းဇယား</strong>
        <SheetHeadActions
          copied={copied}
          confirmRemove={confirmRemove}
          setConfirmRemove={setConfirmRemove}
          onCopy={() => void copySheetText(ledgerToTsv(opening, rows), setCopied)}
          onCsv={() => downloadSheetCsv(`a1-ledger-${ledgerToday()}.csv`, ledgerToCsv(opening, rows))}
          onRemove={onRemove}
          removeLabel="စာရင်းဇယား ဖျက်မယ်"
        />
      </header>

      <div className="note-sheet-table" role="table" aria-label="စာရင်းကြောင်းများ">
        <div className="note-sheet-cols ledger-cols" aria-hidden="true">
          <span>ရက်စွဲ</span><span>အမျိုးအစား</span><span>အကြောင်းအရာ</span><span className="num">ပမာဏ</span><span />
        </div>
        {rows.length === 0 && (
          <p className="note-sheet-empty">စာရင်း မရှိသေးပါ။ အောက်က ＋ ကိုနှိပ်ပြီး ပထမတစ်ကြောင်း စဖြည့်ပါ။</p>
        )}
        {rows.map((row, index) => {
          const typeInfo = LEDGER_TYPES.find((t) => t.id === row.type) || LEDGER_TYPES[4];
          return (
            <div key={row.rowId} className="note-sheet-row ledger-row" role="row">
              <input
                ref={(el) => {
                  if (el) descRefs.current.set(row.rowId, el);
                  else descRefs.current.delete(row.rowId);
                  if (el && focusRowId === row.rowId) {
                    el.focus();
                    setFocusRowId(null);
                  }
                }}
                className="cell desc"
                value={row.description}
                onChange={(e) => patchRow(row.rowId, { description: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    amountRefs.current.get(row.rowId)?.focus();
                    amountRefs.current.get(row.rowId)?.select();
                  }
                }}
                placeholder="အကြောင်းအရာ"
                aria-label="အကြောင်းအရာ"
              />
              <label className="cell amount">
                <input
                  ref={(el) => {
                    if (el) amountRefs.current.set(row.rowId, el);
                    else amountRefs.current.delete(row.rowId);
                  }}
                  value={row.amount}
                  onChange={(e) => patchRow(row.rowId, { amount: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const next = rows[index + 1];
                      if (next) descRefs.current.get(next.rowId)?.focus();
                      else addRow();
                    }
                  }}
                  inputMode="decimal"
                  placeholder="0"
                  aria-label="ပမာဏ"
                />
                <span>Ks</span>
              </label>
              <button
                type="button"
                className="cell-delete"
                aria-label="ဒီစာရင်းကြောင်း ဖျက်မယ်"
                onClick={() => update(opening, rows.filter((r) => r.rowId !== row.rowId))}
              >
                ×
              </button>
              <div className="row-meta">
                <input
                  className="cell date"
                  value={row.date}
                  onChange={(e) => patchRow(row.rowId, { date: e.target.value })}
                  onBlur={(e) => patchRow(row.rowId, { date: normalizeDateInput(e.target.value) || ledgerToday() })}
                  inputMode="numeric"
                  placeholder="YYYY-MM-DD"
                  aria-label="ရက်စွဲ"
                />
                <div className="cell-type-wrap">
                  <button
                    type="button"
                    className={`cell-type ${typeInfo.direction > 0 ? "in" : "out"}`}
                    aria-haspopup="menu"
                    aria-expanded={openTypeRowId === row.rowId}
                    onClick={() => setOpenTypeRowId(openTypeRowId === row.rowId ? null : row.rowId)}
                  >
                    <i aria-hidden="true" />{typeInfo.labelMy}<span aria-hidden="true">▾</span>
                  </button>
                  {openTypeRowId === row.rowId && (
                    <>
                      <button type="button" className="cell-menu-backdrop" aria-label="ပိတ်မယ်" onClick={() => setOpenTypeRowId(null)} />
                      <div className="cell-menu" role="menu" aria-label="အမျိုးအစား ရွေးပါ">
                        {LEDGER_TYPES.map((type) => (
                          <button
                            key={type.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={row.type === type.id}
                            className={row.type === type.id ? "active" : ""}
                            onClick={() => {
                              patchRow(row.rowId, { type: type.id as LedgerTypeId });
                              setOpenTypeRowId(null);
                            }}
                          >
                            <i className={type.direction > 0 ? "in" : "out"} aria-hidden="true" />
                            {type.labelMy}
                            {row.type === type.id && <b aria-hidden="true">✓</b>}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        <button type="button" className="note-sheet-add" onClick={addRow}>＋ ကြောင်းထည့်</button>
      </div>

      <p className="note-sheet-total" aria-live="polite">
        <span>လက်ကျန် <strong>{formatNumber(summary.balance)} Ks</strong></span>
        <span className="in">ဝင် +{formatNumber(summary.inflow)}</span>
        <span className="out">ထွက် −{formatNumber(summary.outflow)}</span>
        {LEDGER_TYPES.filter((t) => summary.totals[t.id] !== 0).map((type) => (
          <span key={type.id} className="part">
            {type.labelMy} {formatNumber(summary.totals[type.id])}
          </span>
        ))}
      </p>

      <label className="note-sheet-opening">
        <span>အစလက်ကျန်</span>
        <input
          value={opening}
          onChange={(e) => update(e.target.value, rows)}
          inputMode="decimal"
          placeholder="0"
          aria-label="အစလက်ကျန်"
        />
        <span>Ks</span>
      </label>
    </section>
  );
}

type HrRow = HrEntry & { rowId: string };
let hrRowSeq = 0;
const withHrRowIds = (entries: HrEntry[]): HrRow[] =>
  entries.map((entry) => ({ ...entry, rowId: `hr-${Date.now()}-${++hrRowSeq}` }));

// HR attendance & salary as plain tables in the sheet, same language
// as the ledger: clock in/out + break per row (or mark ပျက်ကွက်),
// worked hours live, then one salary line per employee below.
function HrBlock({ text, onChange, onRemove }: { text: string; onChange: (text: string) => void; onRemove: () => void }) {
  const initial = parseHr(text);
  const [settings, setSettings] = useState({
    standardHours: String(initial.settings.standardHours),
    overtimeRate: String(initial.settings.overtimeRate),
    workDays: String(initial.settings.workDays),
  });
  const [salaries, setSalaries] = useState<HrSalary[]>(initial.salaries);
  const [rows, setRows] = useState<HrRow[]>(() => withHrRowIds(initial.entries));
  const [copied, setCopied] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
  const [focusSalaryName, setFocusSalaryName] = useState<string | null>(null);
  const nameRefs = useRef(new Map<string, HTMLInputElement>());
  const salaryNameRefs = useRef(new Map<string, HTMLInputElement>());
  const lastEmitted = useRef(text);
  const settingsObj: HrSettings = {
    standardHours: parseLedgerAmount(settings.standardHours) || 8,
    overtimeRate: parseLedgerAmount(settings.overtimeRate) || 1.5,
    workDays: parseLedgerAmount(settings.workDays) || 26,
  };
  const summary = summarizeHr(settingsObj, salaries, rows);

  useEffect(() => {
    if (text === lastEmitted.current) return;
    const parsed = parseHr(text);
    lastEmitted.current = text;
    setSettings({
      standardHours: String(parsed.settings.standardHours),
      overtimeRate: String(parsed.settings.overtimeRate),
      workDays: String(parsed.settings.workDays),
    });
    setSalaries(parsed.salaries);
    setRows(withHrRowIds(parsed.entries));
  }, [text]);

  function update(
    nextSettings: typeof settings,
    nextSalaries: HrSalary[],
    nextRows: HrRow[]
  ) {
    setSettings(nextSettings);
    setSalaries(nextSalaries);
    setRows(nextRows);
    const serialized = serializeHr(
      {
        standardHours: parseLedgerAmount(nextSettings.standardHours) || 8,
        overtimeRate: parseLedgerAmount(nextSettings.overtimeRate) || 1.5,
        workDays: parseLedgerAmount(nextSettings.workDays) || 26,
      },
      nextSalaries,
      nextRows
    );
    lastEmitted.current = serialized;
    onChange(serialized);
  }

  function patchRow(rowId: string, patch: Partial<HrEntry>) {
    update(settings, salaries, rows.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));
  }

  function addRow(absent = false) {
    const row: HrRow = {
      rowId: `hr-${Date.now()}-${++hrRowSeq}`,
      date: rows[rows.length - 1]?.date || ledgerToday(),
      name: rows[rows.length - 1]?.name || "",
      clockIn: "09:00",
      clockOut: "17:00",
      breakMinutes: "0",
      note: "",
      status: absent ? "absent" : "present",
    };
    update(settings, salaries, [...rows, row]);
    setFocusRowId(row.rowId);
  }

  function patchSalary(name: string, patch: Partial<HrSalary>) {
    const exists = salaries.some((s) => s.name === name);
    const next = exists
      ? salaries.map((s) => (s.name === name ? { ...s, ...patch } : s))
      : [...salaries, { name, mode: "daily" as HrSalaryMode, amount: "", ...patch }];
    update(settings, next, rows);
  }

  function renameEmployee(oldName: string, rawNewName: string) {
    const newName = rawNewName.trim().replace(/\|/g, " ");
    if (!newName || newName === oldName) return;
    update(
      settings,
      salaries.map((s) => (s.name === oldName ? { ...s, name: newName } : s)),
      rows.map((r) => (r.name === oldName ? { ...r, name: newName } : r))
    );
  }

  function addEmployee() {
    const taken = new Set(summary.employees.map((e) => e.name));
    let name = "ဝန်ထမ်းအသစ်";
    let n = 2;
    while (taken.has(name)) name = `ဝန်ထမ်းအသစ် ${n++}`;
    update(settings, [...salaries, { name, mode: "daily", amount: "" }], rows);
    setFocusSalaryName(name);
  }

  return (
    <section className="note-sheet hr" aria-label="ဝန်ထမ်းစာရင်း">
      <header className="note-sheet-head">
        <strong>👥 ဝန်ထမ်းစာရင်း</strong>
        <SheetHeadActions
          copied={copied}
          confirmRemove={confirmRemove}
          setConfirmRemove={setConfirmRemove}
          onCopy={() => void copySheetText(hrToTsv(settingsObj, salaries, rows), setCopied)}
          onCsv={() => downloadSheetCsv(`a1-hr-${ledgerToday()}.csv`, hrToCsv(settingsObj, salaries, rows))}
          onRemove={onRemove}
          removeLabel="ဝန်ထမ်းစာရင်း ဖျက်မယ်"
        />
      </header>

      <div className="note-sheet-table" role="table" aria-label="အလုပ်ချိန်မှတ်တမ်း">
        <div className="note-sheet-cols hr-cols" aria-hidden="true">
          <span>ရက်စွဲ</span><span>ဝန်ထမ်း</span><span>ဝင်</span><span>ထွက်</span><span>နား (မိနစ်)</span><span className="num">နာရီ</span><span />
        </div>
        {rows.length === 0 && (
          <p className="note-sheet-empty">အလုပ်ချိန် မမှတ်ရသေးပါ။ အောက်က ＋ ကိုနှိပ်ပြီး စမှတ်ပါ။</p>
        )}
        {rows.map((row) => {
          const absent = row.status === "absent";
          const hours = hrEntryHours(row, settingsObj.standardHours);
          return (
            <div key={row.rowId} className={`note-sheet-row hr-row${absent ? " absent" : ""}`} role="row">
              <input
                ref={(el) => {
                  if (el) nameRefs.current.set(row.rowId, el);
                  else nameRefs.current.delete(row.rowId);
                  if (el && focusRowId === row.rowId) {
                    el.focus();
                    setFocusRowId(null);
                  }
                }}
                className="cell name"
                value={row.name}
                onChange={(e) => patchRow(row.rowId, { name: e.target.value })}
                placeholder="ဝန်ထမ်းအမည်"
                aria-label="ဝန်ထမ်းအမည်"
              />
              <div className="cell hours" aria-label="အလုပ်လုပ်ချိန်">
                {absent ? (
                  <span className="absent-label">ပျက်ကွက်</span>
                ) : hours.complete ? (
                  <>
                    <strong>{formatHours(hours.worked)} နာရီ</strong>
                    {hours.overtime > 0 && <small>OT {formatHours(hours.overtime)}</small>}
                  </>
                ) : (
                  <span className="muted">—</span>
                )}
              </div>
              <button
                type="button"
                className="cell-delete"
                aria-label="ဒီမှတ်တမ်း ဖျက်မယ်"
                onClick={() => update(settings, salaries, rows.filter((r) => r.rowId !== row.rowId))}
              >
                ×
              </button>
              <div className="row-meta hr-meta">
                <input
                  className="cell date"
                  value={row.date}
                  onChange={(e) => patchRow(row.rowId, { date: e.target.value })}
                  onBlur={(e) => patchRow(row.rowId, { date: normalizeDateInput(e.target.value) || ledgerToday() })}
                  inputMode="numeric"
                  placeholder="YYYY-MM-DD"
                  aria-label="ရက်စွဲ"
                />
                <div className="hr-status" role="group" aria-label="အလုပ်ဝင် သို့မဟုတ် ပျက်ကွက်">
                  <button
                    type="button"
                    aria-pressed={!absent}
                    className={!absent ? "active" : ""}
                    onClick={() => patchRow(row.rowId, { status: "present" })}
                  >
                    အလုပ်ဝင်
                  </button>
                  <button
                    type="button"
                    aria-pressed={absent}
                    className={absent ? "active absent" : ""}
                    onClick={() => patchRow(row.rowId, { status: "absent" })}
                  >
                    ပျက်ကွက်
                  </button>
                </div>
                <label className="cell time in">
                  <span>ဝင်</span>
                  <input
                    disabled={absent}
                    value={row.clockIn}
                    onChange={(e) => patchRow(row.rowId, { clockIn: e.target.value })}
                    onBlur={(e) => patchRow(row.rowId, { clockIn: normalizeTimeInput(e.target.value) })}
                    inputMode="numeric"
                    placeholder="09:00"
                    aria-label="အလုပ်ဝင်ချိန်"
                  />
                </label>
                <span className="time-arrow" aria-hidden="true">→</span>
                <label className="cell time out">
                  <span>ထွက်</span>
                  <input
                    disabled={absent}
                    value={row.clockOut}
                    onChange={(e) => patchRow(row.rowId, { clockOut: e.target.value })}
                    onBlur={(e) => patchRow(row.rowId, { clockOut: normalizeTimeInput(e.target.value) })}
                    inputMode="numeric"
                    placeholder="17:00"
                    aria-label="အလုပ်ထွက်ချိန်"
                  />
                </label>
                <label className="cell break">
                  <span>နား</span>
                  <input
                    disabled={absent}
                    value={row.breakMinutes}
                    onChange={(e) => patchRow(row.rowId, { breakMinutes: e.target.value })}
                    inputMode="numeric"
                    placeholder="0"
                    aria-label="နားချိန် မိနစ်"
                  />
                  <span>မိနစ်</span>
                </label>
                <input
                  className="cell note"
                  value={row.note}
                  onChange={(e) => patchRow(row.rowId, { note: e.target.value })}
                  placeholder={absent ? "ပျက်ကွက်ရသည့် အကြောင်း" : "မှတ်ချက်"}
                  aria-label="မှတ်ချက်"
                />
              </div>
            </div>
          );
        })}
        <div className="note-sheet-adds">
          <button type="button" className="note-sheet-add" onClick={() => addRow(false)}>＋ အလုပ်ချိန်ထည့်</button>
          <button type="button" className="note-sheet-add" onClick={() => addRow(true)}>＋ ပျက်ကွက်မှတ်</button>
        </div>
      </div>

      <div className="note-hr-salary">
        <div className="note-hr-salary-head">
          <strong>လစာတွက်ချက်</strong>
          <div>
            <button type="button" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}>
              ⚙ တွက်နည်း
            </button>
            <button type="button" onClick={addEmployee}>＋ ဝန်ထမ်း</button>
          </div>
        </div>
        <p className="note-hr-salary-hint">
          တစ်ဦးချင်း ပေးပုံ ရွေးပါ — <b>လစာ</b> တစ်လစာ၊ <b>နေ့စာ</b> တစ်ရက် လုပ်အားခ၊ <b>နာရီကြေး</b> တစ်နာရီခ။
          နှုန်း ထည့်လိုက်ရင် အလုပ်ဝင်/ပျက်ကွက် မှတ်တမ်းအပေါ် ပေးရမယ့်ငွေ auto တွက်ပေးမယ်။
        </p>
        {showSettings && (
          <div className="note-hr-settings">
            <label>
              <span>ပုံမှန်နာရီ / ရက်</span>
              <input
                value={settings.standardHours}
                onChange={(e) => update({ ...settings, standardHours: e.target.value }, salaries, rows)}
                inputMode="decimal"
                aria-label="ပုံမှန်အလုပ်နာရီ"
              />
            </label>
            <label>
              <span>OT ဆ</span>
              <input
                value={settings.overtimeRate}
                onChange={(e) => update({ ...settings, overtimeRate: e.target.value }, salaries, rows)}
                inputMode="decimal"
                aria-label="OT ဆ"
              />
            </label>
            <label>
              <span>လစာခွဲရက်</span>
              <input
                value={settings.workDays}
                onChange={(e) => update({ ...settings, workDays: e.target.value }, salaries, rows)}
                inputMode="numeric"
                aria-label="လစာခွဲရက်"
              />
            </label>
            <p>
              လစာ (တစ်လ): တစ်လစာ အပြည့်ကနေ ပျက်ကွက်ရက်ကို လစာခွဲရက်နဲ့ စားပြီး နှုတ်တွက်ပါတယ်။
              နေ့စာ (တစ်ရက်): အလုပ်ဝင်ရက် × တစ်ရက် လုပ်အားခ။ နာရီကြေး: အလုပ်လုပ်နာရီ × နှုန်း။
              ပုံမှန်နာရီထက် ပိုလုပ်ရင် သုံးမျိုးလုံးမှာ OT ဆနဲ့ ထပ်ပေါင်းပေးပါတယ်။
            </p>
          </div>
        )}
        {summary.employees.length === 0 && (
          <p className="note-sheet-empty">ဝန်ထမ်း မရှိသေးပါ။ အလုပ်ချိန်မှတ်လိုက်ရင် ဒီမှာ လစာ auto တွက်ပေးပါမယ်။</p>
        )}
        {summary.employees.map((employee) => {
          const modeInfo = HR_SALARY_MODES.find((m) => m.id === employee.mode) || HR_SALARY_MODES[1];
          return (
          <div key={employee.name} className="note-hr-salary-row">
            <input
              ref={(el) => {
                if (el) salaryNameRefs.current.set(employee.name, el);
                else salaryNameRefs.current.delete(employee.name);
                if (el && focusSalaryName === employee.name) {
                  el.focus();
                  el.select();
                  setFocusSalaryName(null);
                }
              }}
              className="cell salary-name"
              defaultValue={employee.name}
              onBlur={(e) => renameEmployee(employee.name, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              aria-label="ဝန်ထမ်းအမည်"
            />
            <div className="salary-modes" role="group" aria-label="လစာပုံစံ">
              {HR_SALARY_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={employee.mode === mode.id}
                  className={employee.mode === mode.id ? "active" : ""}
                  onClick={() => patchSalary(employee.name, { mode: mode.id })}
                >
                  {mode.labelMy} · {mode.unitMy}
                </button>
              ))}
            </div>
            <label className="cell salary-rate">
              <input
                value={salaries.find((s) => s.name === employee.name)?.amount || ""}
                onChange={(e) => patchSalary(employee.name, { amount: e.target.value })}
                inputMode="decimal"
                placeholder="နှုန်း"
                aria-label={`${modeInfo.labelMy} နှုန်း ${modeInfo.unitMy}`}
              />
              <span>Ks / {modeInfo.unitMy.replace("တစ်", "")}</span>
            </label>
            <div className="salary-result">
              <span>ဝင် {employee.days} ရက် • ပျက် {employee.absentDays} ရက် • {formatHours(employee.workedHours)} နာရီ{employee.overtimeHours > 0 ? ` • OT ${formatHours(employee.overtimeHours)}` : ""}</span>
              <strong>{formatNumber(Math.round(employee.pay))} Ks</strong>
            </div>
          </div>
          );
        })}
        {summary.employees.length > 0 && (
          <p className="note-sheet-total" aria-live="polite">
            <span>ပေးရမယ့် လစာစုစုပေါင်း <strong>{formatNumber(Math.round(summary.totalPay))} Ks</strong></span>
            <span className="part">ဝန်ထမ်း {summary.employees.length} ယောက်</span>
            <span className="part">နာရီ {formatHours(summary.totalHours)}{summary.totalOvertimeHours > 0 ? ` • OT ${formatHours(summary.totalOvertimeHours)}` : ""}</span>
            <span className="part">ပျက်ကွက် {summary.totalAbsentDays} ရက်</span>
          </p>
        )}
      </div>
    </section>
  );
}

export default function NoteBlockEditor({ content, onChange, onAttachClick, onVoiceClick, listening, registerInsertText, autoFocus }: Props) {
  const [blocks, setBlocks] = useState<NoteBlock[]>(() => parseNoteBlocks(content));
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Tap-a-number menu + multi-select combine (+ − × ÷).
  const [numMenu, setNumMenu] = useState<{ token: NumTokenRef; x: number; y: number; copied?: boolean } | null>(null);
  const [numTokens, setNumTokens] = useState<NumTokenRef[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[] | null>(null);
  const [numRects, setNumRects] = useState<{ key: string; left: number; top: number; width: number; height: number }[]>([]);
  const [numBarMsg, setNumBarMsg] = useState<string | null>(null);
  // Where the total will land. The user places it by tapping anywhere
  // in the sheet while selecting numbers (a blinking marker shows the
  // spot); it starts at the cursor place held before the first number
  // was tapped, so "put the cursor there, then pick numbers" works too.
  const [answerCursor, setAnswerCursor] = useState<{ blockId: string; offset: number } | null>(null);
  const [numCaretRect, setNumCaretRect] = useState<{ left: number; top: number; height: number } | null>(null);
  const savedCursorRef = useRef<{ blockId: string; offset: number } | null>(null);
  const caretBeforeTapRef = useRef<{ blockId: string; offset: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const refs = useRef(new Map<string, HTMLElement>());
  const lastEmitted = useRef(content);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;

  // External change (AI replace, version restore, template, voice):
  // reparse only when it is not our own typing coming back.
  useEffect(() => {
    if (content !== lastEmitted.current) {
      lastEmitted.current = content;
      setBlocks(parseNoteBlocks(content));
    }
  }, [content]);

  function emit(next: NoteBlock[]) {
    blocksRef.current = next;
    setBlocks(next);
    const md = serializeNoteBlocks(next);
    lastEmitted.current = md;
    onChange(md);
  }

  function syncBlockText(id: string) {
    const el = refs.current.get(id);
    if (!el) return blocksRef.current;
    const text = blockMarkdown(el);
    const next = blocksRef.current.map((b) => (b.id === id ? { ...b, text } : b));
    blocksRef.current = next;
    const md = serializeNoteBlocks(next);
    lastEmitted.current = md;
    onChange(md);
    return next;
  }

  // Calculation state per block index, from the serialized note so
  // named values / totals across blocks keep working.
  const calculations = useMemo(() => {
    const md = serializeNoteBlocks(blocks);
    const byBlock = new Map<string, { display: string; value: number; stale?: boolean; answered?: boolean }>();
    // Map serialized line -> block: each block is one line except code.
    let line = 0;
    const lineToBlock = new Map<number, string>();
    for (const b of blocks) {
      lineToBlock.set(line, b.id);
      line += (b.type === "code" || b.type === "ledger" || b.type === "hr") ? b.text.split("\n").length + 2 : 1;
    }
    for (const calc of evaluateNoteCalculations(md)) {
      const id = lineToBlock.get(calc.line);
      if (id) byBlock.set(id, calc);
    }
    return byBlock;
  }, [blocks]);

  function focusBlock(id: string, atEnd = true) {
    requestAnimationFrame(() => {
      const el = refs.current.get(id);
      if (el) placeCursor(el, atEnd);
    });
  }

  // --- Tap-a-number ---------------------------------------------------
  function scanNumTokens(): NumTokenRef[] {
    const tokens: NumTokenRef[] = [];
    for (const b of blocksRef.current) {
      if (!isTextBlock(b)) continue;
      const el = refs.current.get(b.id);
      if (!el) continue;
      for (const t of findNumberTokens(el.textContent || "")) {
        tokens.push({ blockId: b.id, ...t });
      }
    }
    return tokens;
  }

  // Tap (or long-press) directly ON a number in prose -> compact
  // in-app menu: ရွေးမယ် / အကုန်ရွေး / Copy / Cut. Typing dismisses
  // it, so editing the number itself is never blocked. Placing the
  // cursor beside or between numbers is NOT a number tap — the user
  // may just want to type there — so the menu only opens when the
  // point lands inside the number's own rendered rect, never from a
  // caret offset sitting on the number's start/end boundary.
  function handleNumberTap(block: NoteBlock, x: number, y: number): boolean {
    if (selectedKeys !== null) return false;
    const el = refs.current.get(block.id);
    if (!el) return false;
    const offset = offsetFromPoint(el, x, y);
    const token = findNumberTokens(el.textContent || "").find((t) => {
      const range = rangeForOffsets(el, t.start, t.end);
      if (!range) return false;
      for (const r of range.getClientRects()) {
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
      }
      return false;
    });
    if (!token) {
      // Tapping plain prose (or beside/between numbers) is the user
      // placing their cursor — remember it as the answer spot, close
      // any open number menu, and leave typing completely unblocked.
      if (offset !== null) savedCursorRef.current = { blockId: block.id, offset };
      setNumMenu(null);
      return false;
    }
    // The answer spot is the cursor place the user held BEFORE tapping
    // this number (captured on pointerdown, before the tap moved the
    // caret). Only when there was no such place — or it sat inside this
    // very number — does the answer default to right after the number.
    const before = caretBeforeTapRef.current;
    const beforeInsideToken =
      before && before.blockId === block.id && before.offset > token.start && before.offset < token.end;
    savedCursorRef.current =
      before && !beforeInsideToken ? before : { blockId: block.id, offset: token.end };
    setNumMenu({ token: { blockId: block.id, ...token }, x, y });
    return true;
  }

  // Remember the caret place just before a tap moves it, so a cursor
  // the user deliberately placed stays the answer spot.
  function captureCaretBeforeTap() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.anchorNode) return;
    for (const b of blocksRef.current) {
      if (!isTextBlock(b)) continue;
      const el = refs.current.get(b.id);
      if (!el || !el.contains(sel.anchorNode)) continue;
      const before = sel.getRangeAt(0).cloneRange();
      before.selectNodeContents(el);
      before.setEnd(sel.anchorNode, sel.anchorOffset);
      caretBeforeTapRef.current = { blockId: b.id, offset: before.toString().length };
      return;
    }
  }

  // While selecting numbers, tapping anywhere in the sheet moves the
  // answer spot there — selection stays untouched.
  function placeAnswerCursor(block: NoteBlock, x: number, y: number) {
    const el = refs.current.get(block.id);
    if (!el) return;
    const text = el.textContent || "";
    const offset = offsetFromPoint(el, x, y);
    setAnswerCursor({ blockId: block.id, offset: offset === null ? text.length : offset });
    setNumBarMsg(null);
  }

  function enterNumSelect(all: boolean) {
    const tokens = scanNumTokens();
    setNumTokens(tokens);
    setNumBarMsg("အဖြေပေါ်ချင်တဲ့နေရာကို ထောက်ပြီး cursor ချပါ");
    setAnswerCursor(savedCursorRef.current);
    setSelectedKeys(
      all ? tokens.map(numTokenKey) : numMenu ? [numTokenKey(numMenu.token)] : []
    );
    setNumMenu(null);
    // Hide the keyboard while picking numbers; the answer spot is kept
    // and shown with a blinking marker the user can move by tapping.
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  function exitNumSelect() {
    setSelectedKeys(null);
    setNumTokens([]);
    setNumRects([]);
    setNumBarMsg(null);
    setAnswerCursor(null);
    setNumCaretRect(null);
  }

  function toggleNumToken(token: NumTokenRef) {
    const key = numTokenKey(token);
    setNumBarMsg(null);
    setSelectedKeys((prev) =>
      prev === null ? prev : prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  // Highlight rects are an overlay — the editable DOM is never mutated
  // just to show selection, so typing/calc behaviour cannot break.
  useEffect(() => {
    if (selectedKeys === null) return;
    function measure() {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const wrapRect = wrap.getBoundingClientRect();
      const rects: typeof numRects = [];
      for (const token of numTokens) {
        const el = refs.current.get(token.blockId);
        if (!el) continue;
        const range = rangeForOffsets(el, token.start, token.end);
        if (!range) continue;
        for (const r of range.getClientRects()) {
          rects.push({
            key: numTokenKey(token),
            left: r.left - wrapRect.left - 3,
            top: r.top - wrapRect.top - 2,
            width: r.width + 6,
            height: r.height + 4,
          });
        }
      }
      setNumRects(rects);
      // Blinking marker at the answer spot the user tapped.
      const spot = answerCursor;
      const spotEl = spot ? refs.current.get(spot.blockId) : null;
      if (spot && spotEl) {
        const text = spotEl.textContent || "";
        const at = Math.min(spot.offset, text.length);
        const range = rangeForOffsets(spotEl, at, at);
        const r = range?.getBoundingClientRect();
        if (r && (r.height > 0 || text.length === 0)) {
          const lineHeight = parseFloat(getComputedStyle(spotEl).lineHeight) || 22;
          setNumCaretRect({
            left: r.left - wrapRect.left - 1,
            top: r.top - wrapRect.top + Math.max(0, ((r.height || lineHeight) - lineHeight) / 2),
            height: lineHeight,
          });
        } else {
          setNumCaretRect(null);
        }
      } else {
        setNumCaretRect(null);
      }
    }
    const raf = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKeys === null, numTokens, answerCursor]);

  // Escape closes the menu / leaves select mode; scrolling closes the
  // floating menu so it never detaches from its number.
  useEffect(() => {
    if (!numMenu && selectedKeys === null) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (numMenu) setNumMenu(null);
      else exitNumSelect();
    }
    function onScroll() {
      if (numMenu) setNumMenu(null);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numMenu, selectedKeys === null]);

  async function copyNumToken() {
    if (!numMenu) return;
    try {
      await navigator.clipboard.writeText(numMenu.token.text);
    } catch {
      const area = document.createElement("textarea");
      area.value = numMenu.token.text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setNumMenu({ ...numMenu, copied: true });
    window.setTimeout(() => setNumMenu(null), 900);
  }

  async function cutNumToken() {
    if (!numMenu) return;
    const { token } = numMenu;
    try {
      await navigator.clipboard.writeText(token.text);
    } catch {
      /* still cut — the number leaves the note either way */
    }
    const el = refs.current.get(token.blockId);
    setNumMenu(null);
    if (!el) return;
    const range = rangeForOffsets(el, token.start, token.end);
    if (range) range.deleteContents();
    if (!(el.textContent || "").trim()) el.innerHTML = "";
    syncBlockText(token.blockId);
    setBlocks([...blocksRef.current]);
    placeCursorAtOffset(el, token.start);
  }

  // The total lands at the answer spot the user placed: the place they
  // tapped in the sheet while selecting, or the cursor place they held
  // before tapping the first number. If that spot sits inside a
  // number, the answer goes right after that number, never splitting it.
  function insertAnswerAtCursor(display: string, spot?: { blockId: string; offset: number } | null) {
    const cursor = spot ?? answerCursor ?? savedCursorRef.current;
    const current = blocksRef.current;
    let target =
      (cursor && current.find((b) => b.id === cursor.blockId && isTextBlock(b))) || null;
    if (!target) target = [...current].reverse().find(isTextBlock) || null;
    if (!target) {
      const fresh = newBlock("p", display);
      emit([...current, fresh]);
      focusBlock(fresh.id);
      return;
    }
    const el = refs.current.get(target.id);
    if (!el) return;
    const text = el.textContent || "";
    let offset =
      cursor && target.id === cursor.blockId
        ? Math.min(cursor.offset, text.length)
        : text.length;
    const inside = findNumberTokens(text).find((t) => offset > t.start && offset < t.end);
    if (inside) offset = inside.end;
    const before = text.slice(0, offset);
    const after = text.slice(offset);
    const lead = before && !/[\s(=]$/.test(before) ? " " : "";
    const trail = after && !/^[\s).,;:]/.test(after) ? " " : "";
    const insert = `${lead}${display}${trail}`;
    insertTextAtOffset(el, offset, insert);
    syncBlockText(target.id);
    setBlocks([...blocksRef.current]);
    placeCursorAtOffset(el, offset + insert.length);
  }

  function applyNumOperator(op: string) {
    if (selectedKeys === null) return;
    const chosen = numTokens.filter((t) => selectedKeys.includes(numTokenKey(t)));
    const result = computeNumberSelection(chosen.map((t) => t.value), op);
    if (!result.ok) {
      setNumBarMsg(
        result.error === "divide-by-zero"
          ? "သုညနဲ့ စားလို့ မရပါ — ကိန်း ပြန်ရွေးပါ"
          : "ကိန်း ၂ ခုအနည်းဆုံး ရွေးပါ"
      );
      return;
    }
    const spot = answerCursor ?? savedCursorRef.current;
    exitNumSelect();
    // Let contentEditable switch back on before inserting + focusing.
    requestAnimationFrame(() => insertAnswerAtCursor(result.display, spot));
  }

  // Delete every selected number (select-all included) in one tap,
  // eating one neighbouring space each so the prose stays clean.
  function deleteSelectedNumbers() {
    if (selectedKeys === null) return;
    const chosen = numTokens.filter((t) => selectedKeys.includes(numTokenKey(t)));
    if (!chosen.length) return;
    const byBlock = new Map<string, NumTokenRef[]>();
    for (const token of chosen) {
      const list = byBlock.get(token.blockId) || [];
      list.push(token);
      byBlock.set(token.blockId, list);
    }
    let cursorSpot: { blockId: string; offset: number } | null = null;
    for (const [blockId, tokens] of byBlock) {
      const el = refs.current.get(blockId);
      if (!el) continue;
      const ranges = numberDeleteRanges(el.textContent || "", tokens);
      for (const range of ranges) {
        const domRange = rangeForOffsets(el, range.start, range.end);
        if (domRange) domRange.deleteContents();
      }
      if (!(el.textContent || "").trim()) el.innerHTML = "";
      syncBlockText(blockId);
      if (!cursorSpot && ranges.length) {
        cursorSpot = { blockId, offset: ranges[ranges.length - 1].start };
      }
    }
    exitNumSelect();
    setBlocks([...blocksRef.current]);
    // Land the typing cursor where the first deleted number was.
    if (cursorSpot) {
      const spot = cursorSpot;
      requestAnimationFrame(() => {
        const el = refs.current.get(spot.blockId);
        if (el) placeCursorAtOffset(el, Math.min(spot.offset, (el.textContent || "").length));
      });
    }
  }

  function handleInput(block: NoteBlock) {
    const el0 = refs.current.get(block.id);
    if (el0 && !(el0.textContent || "").trim() && el0.innerHTML !== "") el0.innerHTML = "";
    const next = syncBlockText(block.id);
    // Markdown shortcuts typed at line start become styled blocks, so the
    // user never sees raw symbols: "1. " numbered, "- " bullet,
    // "- [ ] " checklist, "# " heading, "> " quote. Convert only when the
    // cursor sits right after the prefix+space that was just typed.
    const meNow = next.find((b) => b.id === block.id);
    // Slash insert, Notion-style but simpler: type /စာရင်း or /ဝန်ထမ်း
    // (or /ledger, /hr) on its own line and the table appears in-sheet.
    if (meNow && meNow.type === "p") {
      const slash = meNow.text.trim().toLowerCase();
      const slashType =
        slash === "/ledger" || slash === "/accounting" || slash === "/စာရင်း" || slash === "/စာရင်းဇယား"
          ? "ledger"
          : slash === "/hr" || slash === "/ဝန်ထမ်း" || slash === "/လစာ"
            ? "hr"
            : null;
      if (slashType) {
        const table = newBlock(
          slashType,
          slashType === "ledger"
            ? serializeLedger(0, [])
            : serializeHr({ standardHours: 8, overtimeRate: 1.5, workDays: 26 }, [], [])
        );
        const fresh = newBlock("p");
        const idx = next.findIndex((b) => b.id === block.id);
        emit([...next.slice(0, idx), table, fresh, ...next.slice(idx + 1)]);
        setFocusedId(table.id);
        return;
      }
    }
    if (meNow && meNow.type === "p") {
      const shortcuts: { re: RegExp; type: NoteBlock["type"] }[] = [
        { re: /^- \[( |x|X)\] /, type: "check" },
        { re: /^\d+[.)] /, type: "number" },
        { re: /^[-*] /, type: "bullet" },
        { re: /^### /, type: "h3" },
        { re: /^## /, type: "h2" },
        { re: /^# /, type: "h1" },
        { re: /^> /, type: "quote" },
      ];
      for (const sc of shortcuts) {
        const m = meNow.text.match(sc.re);
        if (!m) continue;
        const el = refs.current.get(block.id);
        const sel = window.getSelection();
        let offset: number | null = null;
        if (el && sel && sel.rangeCount && sel.anchorNode && el.contains(sel.anchorNode)) {
          const before = sel.getRangeAt(0).cloneRange();
          before.selectNodeContents(el);
          before.setEnd(sel.anchorNode, sel.anchorOffset);
          offset = before.toString().length;
        }
        if (offset !== m[0].length) break;
        const rest = meNow.text.slice(m[0].length);
        const converted = next.map((b) =>
          b.id === block.id
            ? { ...b, type: sc.type, text: rest, ...(sc.type === "check" ? { checked: /x/i.test(m[1] || "") } : {}) }
            : b
        );
        if (el) el.innerHTML = inlineToHtml(rest);
        emit(converted);
        focusBlock(block.id, false);
        return;
      }
    }
    // Live-update a stale written answer: 12+3+5= 15 -> 12+3+5= 20
    const md = serializeNoteBlocks(next);
    const calcs = evaluateNoteCalculations(md);
    let line = 0;
    for (const b of next) {
      if (b.id === block.id) break;
      line += (b.type === "code" || b.type === "ledger" || b.type === "hr") ? b.text.split("\n").length + 2 : 1;
    }
    const calc = calcs.find((c) => c.line === line);
    if (calc?.answered && calc.stale) {
      const el = refs.current.get(block.id);
      const current = next.find((b) => b.id === block.id);
      if (el && current) {
        const updated = current.text.replace(/=\s*-?[\d,]+(?:\.\d+)?\s*$/, `= ${calc.display}`);
        if (updated !== current.text) {
          const sel = window.getSelection();
          const offset = sel && sel.rangeCount ? sel.getRangeAt(0).startOffset : null;
          el.innerHTML = inlineToHtml(updated);
          if (offset !== null) {
            const range = document.createRange();
            const textNode = el.firstChild;
            if (textNode) {
              range.setStart(textNode, Math.min(offset, (textNode.textContent || "").length));
              range.collapse(true);
              sel?.removeAllRanges();
              sel?.addRange(range);
            }
          }
          const fixed = next.map((b) => (b.id === block.id ? { ...b, text: updated } : b));
          blocksRef.current = fixed;
          setBlocks(fixed);
          const fixedMd = serializeNoteBlocks(fixed);
          lastEmitted.current = fixedMd;
          onChange(fixedMd);
        }
      }
    }
    // Keep React state in step for calc chips / numbering.
    setBlocks([...blocksRef.current]);
  }

  function handleEnter(block: NoteBlock, e: React.KeyboardEvent) {
    if (e.shiftKey) return; // line break inside block
    e.preventDefault();
    const current = syncBlockText(block.id);
    const index = current.findIndex((b) => b.id === block.id);
    const me = current[index];
    const calc = calculations.get(block.id);

    // Calculation: "12+3=" + Enter writes the answer, then new block.
    if (calc && me.text.trim().endsWith("=")) {
      const el = refs.current.get(block.id);
      const answered = `${me.text.replace(/\s+$/, "")} ${calc.display}`;
      if (el) el.innerHTML = inlineToHtml(answered);
      const withAnswer = current.map((b) => (b.id === block.id ? { ...b, text: answered } : b));
      const fresh = newBlock("p");
      const next = [...withAnswer.slice(0, index + 1), fresh, ...withAnswer.slice(index + 1)];
      emit(next);
      focusBlock(fresh.id, false);
      return;
    }

    const listTypes: NoteBlock["type"][] = ["bullet", "number", "check", "quote"];
    if (listTypes.includes(me.type) && !me.text.trim()) {
      // Empty list item + Enter exits the list.
      const next = current.map((b) => (b.id === block.id ? { ...b, type: "p" as const, checked: undefined } : b));
      emit(next);
      focusBlock(block.id, false);
      return;
    }
    const nextType = listTypes.includes(me.type) ? me.type : "p";
    // Split at cursor: text after the cursor moves to the new block.
    let afterText = "";
    const el = refs.current.get(block.id);
    const sel = window.getSelection();
    if (el && sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      const afterRange = range.cloneRange();
      afterRange.selectNodeContents(el);
      afterRange.setStart(range.endContainer, range.endOffset);
      const holder = document.createElement("div");
      holder.appendChild(afterRange.cloneContents());
      afterText = [...holder.childNodes].map(nodeToMarkdown).join("");
      if (afterText) {
        afterRange.deleteContents();
        const trimmed = syncBlockText(block.id);
        const fresh = newBlock(nextType, afterText);
        const idx = trimmed.findIndex((b) => b.id === block.id);
        emit([...trimmed.slice(0, idx + 1), fresh, ...trimmed.slice(idx + 1)]);
        focusBlock(fresh.id, false);
        return;
      }
    }
    const fresh = newBlock(nextType);
    const next = [...current.slice(0, index + 1), fresh, ...current.slice(index + 1)];
    emit(next);
    focusBlock(fresh.id, false);
  }

  function handleBackspace(block: NoteBlock, e: React.KeyboardEvent) {
    const el = refs.current.get(block.id);
    const sel = window.getSelection();
    if (!el || !sel || !sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const before = range.cloneRange();
    before.selectNodeContents(el);
    before.setEnd(range.startContainer, range.startOffset);
    const atStart = before.toString().length === 0;
    if (!atStart) return;
    const current = syncBlockText(block.id);
    const index = current.findIndex((b) => b.id === block.id);
    const me = current[index];
    if (me.type !== "p") {
      e.preventDefault();
      emit(current.map((b) => (b.id === block.id ? { ...b, type: "p" as const, checked: undefined } : b)));
      focusBlock(block.id, false);
      return;
    }
    if (index === 0) return;
    e.preventDefault();
    const prev = current[index - 1];
    if (prev.type === "ledger" || prev.type === "hr") {
      // Structured table rows are edited in their own fields; never merge
      // following prose into the table storage text.
      e.preventDefault();
      return;
    }
    if (prev.type === "divider") {
      emit(current.filter((b) => b.id !== prev.id));
      focusBlock(block.id, false);
      return;
    }
    const prevEl = refs.current.get(prev.id);
    if (prevEl && el) {
      // Merge this block's content into the previous one.
      const mergedText = prev.text + me.text;
      prevEl.innerHTML = inlineToHtml(mergedText);
      const next = current
        .map((b) => (b.id === prev.id ? { ...b, text: mergedText } : b))
        .filter((b) => b.id !== block.id);
      emit(next);
      requestAnimationFrame(() => {
        const target = refs.current.get(prev.id);
        if (!target) return;
        target.focus();
        const textNode = target.firstChild;
        const r = document.createRange();
        if (textNode) r.setStart(textNode, Math.min(prev.text.length, (textNode.textContent || "").length));
        else r.selectNodeContents(target);
        r.collapse(true);
        const s = window.getSelection();
        s?.removeAllRanges();
        s?.addRange(r);
      });
    }
  }

  function setBlockType(type: NoteBlock["type"]) {
    const id = focusedId || blocksRef.current[blocksRef.current.length - 1]?.id;
    if (!id) return;
    const current = syncBlockText(id);
    const me = current.find((b) => b.id === id);
    if (!me || me.type === "ledger" || me.type === "hr") return;
    const nextType = me.type === type ? "p" : type;
    emit(current.map((b) => (b.id === id ? { ...b, type: nextType, checked: nextType === "check" ? !!b.checked : undefined } : b)));
    focusBlock(id);
  }

  function format(command: string, value?: string) {
    const id = focusedId;
    const el = id ? refs.current.get(id) : null;
    if (el) el.focus();
    document.execCommand("styleWithCSS", false, command === "hiliteColor" ? "true" : "false");
    document.execCommand(command, false, value);
    if (id) handleInput(blocksRef.current.find((b) => b.id === id) || newBlock("p"));
  }

  function insertDivider() {
    const id = focusedId || blocksRef.current[blocksRef.current.length - 1]?.id;
    const current = id ? syncBlockText(id) : blocksRef.current;
    const index = id ? current.findIndex((b) => b.id === id) : current.length - 1;
    const divider = newBlock("divider");
    const fresh = newBlock("p");
    emit([...current.slice(0, index + 1), divider, fresh, ...current.slice(index + 1)]);
    focusBlock(fresh.id, false);
  }

  // One tap from inside the sheet: accounting / HR tables drop in at the
  // cursor like any other block — no template hunt, no separate app feel.
  function insertStructured(type: "ledger" | "hr") {
    const id = focusedId || blocksRef.current[blocksRef.current.length - 1]?.id;
    const current = id ? syncBlockText(id) : blocksRef.current;
    const index = id ? current.findIndex((b) => b.id === id) : current.length - 1;
    const table = newBlock(
      type,
      type === "ledger"
        ? serializeLedger(0, [])
        : serializeHr({ standardHours: 8, overtimeRate: 1.5, workDays: 26 }, [], [])
    );
    const fresh = newBlock("p");
    const focused = current[index];
    if (focused && focused.type === "p" && !focused.text.trim()) {
      emit([...current.slice(0, index), table, fresh, ...current.slice(index + 1)]);
    } else {
      emit([...current.slice(0, index + 1), table, fresh, ...current.slice(index + 1)]);
    }
    setFocusedId(table.id);
  }

  // Voice dictation appends into the focused (or last) block.
  useEffect(() => {
    registerInsertText((text: string) => {
      const current = blocksRef.current;
      const target = current.find((b) => b.id === focusedId && b.type !== "ledger" && b.type !== "hr" && b.type !== "divider") || [...current].reverse().find((b) => b.type !== "divider" && b.type !== "ledger" && b.type !== "hr");
      if (!target) return;
      const el = refs.current.get(target.id);
      const merged = target.text ? `${target.text} ${text}` : text;
      if (el) el.innerHTML = inlineToHtml(merged);
      emit(current.map((b) => (b.id === target.id ? { ...b, text: merged } : b)));
      focusBlock(target.id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedId]);

  useEffect(() => {
    if (!autoFocus) return;
    const first = blocksRef.current.find((b) => b.type !== "divider" && b.type !== "ledger" && b.type !== "hr");
    if (first) focusBlock(first.id, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focusedType = blocks.find((b) => b.id === focusedId)?.type;
  const numSelectActive = selectedKeys !== null;
  const chosenTokens = numSelectActive
    ? numTokens.filter((t) => selectedKeys.includes(numTokenKey(t)))
    : [];
  let numberCounter = 0;

  return (
    <div className="note-blocks-wrap" ref={wrapRef}>
      <div className="note-blocks" role="textbox" aria-label="Note content" aria-multiline="true">
        {blocks.map((block, index) => {
          if (block.type === "number") numberCounter += 1;
          else numberCounter = 0;
          const calc = calculations.get(block.id);
          const showCalcChip = calc && (block.text.trim().endsWith("=") || calc.stale);
          if (block.type === "ledger") {
            return (
              <div key={block.id} className="note-block ledger" onFocus={() => setFocusedId(block.id)}>
                <LedgerBlock
                  text={block.text}
                  onChange={(text) => {
                    const current = blocksRef.current;
                    emit(current.map((b) => (b.id === block.id ? { ...b, text } : b)));
                  }}
                  onRemove={() => emit(blocksRef.current.filter((b) => b.id !== block.id))}
                />
              </div>
            );
          }
          if (block.type === "hr") {
            return (
              <div key={block.id} className="note-block hr" onFocus={() => setFocusedId(block.id)}>
                <HrBlock
                  text={block.text}
                  onChange={(text) => {
                    const current = blocksRef.current;
                    emit(current.map((b) => (b.id === block.id ? { ...b, text } : b)));
                  }}
                  onRemove={() => emit(blocksRef.current.filter((b) => b.id !== block.id))}
                />
              </div>
            );
          }
          if (block.type === "divider") {
            return (
              <div key={block.id} className="note-block divider">
                <hr />
                <button
                  aria-label="Remove divider"
                  onClick={() => emit(blocksRef.current.filter((b) => b.id !== block.id))}
                >×</button>
              </div>
            );
          }
          const placeholder =
            blocks.length === 1 && !block.text
              ? "ဒီမှာရေးလိုက်ပါ…"
              : block.type === "check" || block.type === "bullet" || block.type === "number"
                ? "ဖြည့်ပါ…"
                : "";
          return (
            <div key={block.id} className={`note-block ${block.type} ${block.checked ? "done" : ""}`}>
              {block.type === "bullet" && <span className="note-block-marker" aria-hidden="true">•</span>}
              {block.type === "number" && <span className="note-block-marker number" aria-hidden="true">{numberCounter}.</span>}
              {block.type === "check" && (
                <button
                  className={`note-check ${block.checked ? "checked" : ""}`}
                  aria-label={block.checked ? "Mark not done" : "Mark done"}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const current = syncBlockText(block.id);
                    emit(current.map((b) => (b.id === block.id ? { ...b, checked: !b.checked } : b)));
                  }}
                >{block.checked ? "✓" : ""}</button>
              )}
              <div
                ref={(el) => {
                  if (el) {
                    refs.current.set(block.id, el);
                    if (el.dataset.blockId !== block.id) {
                      el.dataset.blockId = block.id;
                      el.innerHTML = inlineToHtml(block.text);
                    }
                  } else {
                    refs.current.delete(block.id);
                  }
                }}
                className="note-block-edit"
                contentEditable={!numSelectActive}
                suppressContentEditableWarning
                data-placeholder={placeholder}
                onFocus={() => setFocusedId(block.id)}
                onInput={() => {
                  if (numMenu) setNumMenu(null);
                  handleInput(block);
                }}
                onPointerDown={() => {
                  if (!numSelectActive) captureCaretBeforeTap();
                }}
                onClick={(e) => {
                  if (numSelectActive) {
                    // Tapping the sheet while selecting only moves the
                    // answer spot; number highlights handle toggling.
                    placeAnswerCursor(block, e.clientX, e.clientY);
                    return;
                  }
                  if (window.getSelection()?.isCollapsed === false) return;
                  handleNumberTap(block, e.clientX, e.clientY);
                }}
                onContextMenu={(e) => {
                  // Long-press on a number shows our menu, not the
                  // browser's. Long-press elsewhere keeps native paste etc.
                  if (handleNumberTap(block, e.clientX, e.clientY)) e.preventDefault();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleEnter(block, e);
                  else if (e.key === "Backspace") handleBackspace(block, e);
                }}
                onPaste={(e) => {
                  const files = [...e.clipboardData.files];
                  if (files.length) return; // parent handles file paste via bubbling? no: handled below
                  e.preventDefault();
                  const text = e.clipboardData.getData("text/plain");
                  document.execCommand("insertText", false, text);
                }}
              />
              {showCalcChip && (
                <button
                  className="note-calc-chip"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const el = refs.current.get(block.id);
                    const current = syncBlockText(block.id);
                    const me = current.find((b) => b.id === block.id);
                    if (!me) return;
                    const answered = me.text.trim().endsWith("=")
                      ? `${me.text.replace(/\s+$/, "")} ${calc.display}`
                      : me.text.replace(/=\s*-?[\d,]+(?:\.\d+)?\s*$/, `= ${calc.display}`);
                    if (el) el.innerHTML = inlineToHtml(answered);
                    emit(current.map((b) => (b.id === block.id ? { ...b, text: answered } : b)));
                    focusBlock(block.id);
                  }}
                >= {calc.display}</button>
              )}
              <span className="note-block-index" aria-hidden="true">{index === -1 ? "" : ""}</span>
            </div>
          );
        })}
      </div>

      {numSelectActive && (
        <div className="note-num-overlay" aria-hidden="false">
          {numCaretRect && (
            <span
              className="note-num-caret"
              aria-hidden="true"
              style={{ left: numCaretRect.left, top: numCaretRect.top, height: numCaretRect.height }}
            />
          )}
          {numRects.map((rect, i) => {
            const token = numTokens.find((t) => numTokenKey(t) === rect.key);
            if (!token) return null;
            const order = chosenTokens.findIndex((t) => numTokenKey(t) === rect.key);
            const selected = order >= 0;
            return (
              <button
                key={`${rect.key}-${i}`}
                type="button"
                className={`note-num-hl${selected ? " selected" : ""}`}
                style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
                aria-pressed={selected}
                aria-label={`ကိန်း ${token.text}${selected ? " ရွေးထားပြီး" : " ရွေးမယ်"}`}
                onClick={() => toggleNumToken(token)}
              >
                {selected && <span className="note-num-badge">{order + 1}</span>}
              </button>
            );
          })}
        </div>
      )}

      {numMenu && (
        <div
          className="note-num-menu"
          role="menu"
          aria-label={`ကိန်း ${numMenu.token.text}`}
          style={{
            left: Math.max(8, Math.min(numMenu.x - 130, (typeof window !== "undefined" ? window.innerWidth : 360) - 268)),
            top: numMenu.y > 110 ? numMenu.y - 56 : numMenu.y + 26,
          }}
        >
          <button type="button" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => enterNumSelect(false)}>
            ရွေးမယ်
          </button>
          <button type="button" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => enterNumSelect(true)}>
            အကုန်ရွေး
          </button>
          <button type="button" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => void copyNumToken()}>
            {numMenu.copied ? "✓ Copy ပြီးပြီ" : "Copy"}
          </button>
          <button type="button" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => void cutNumToken()}>
            Cut
          </button>
        </div>
      )}

      {numSelectActive ? (
        <div className="note-num-bar" aria-label="ကိန်းရွေးပြီး တွက်မယ်">
          <div className="note-num-bar-info" aria-live="polite">
            <strong>
              {chosenTokens.length > 0
                ? `ကိန်း ${chosenTokens.length} ခု`
                : "ကိန်းရွေးပါ"}
            </strong>
            <span>
              {numBarMsg ||
                (chosenTokens.length === 1
                  ? "နောက်ထပ် ကိန်းတစ်ခု ထပ်ရွေးပါ"
                  : chosenTokens.map((t) => formatNumber(t.value)).join(" · "))}
            </span>
          </div>
          <div className="note-num-ops" role="group" aria-label="သင်္ချာ သင်္ဂေတ">
            {["+", "−", "×", "÷"].map((op) => (
              <button
                key={op}
                type="button"
                disabled={chosenTokens.length < 2}
                aria-label={
                  op === "+" ? "ပေါင်းမယ်" : op === "−" ? "နှုတ်မယ်" : op === "×" ? "မြှောက်မယ်" : "စားမယ်"
                }
                onClick={() => applyNumOperator(op === "−" ? "-" : op)}
              >
                {op}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="note-num-del"
            disabled={chosenTokens.length < 1}
            aria-label="ရွေးထားတဲ့ ကိန်းတွေ ဖျက်မယ်"
            onClick={deleteSelectedNumbers}
          >
            ⌫ ဖျက်
          </button>
          <button type="button" className="note-num-close" aria-label="ကိန်းရွေးတာ ပိတ်မယ်" onClick={exitNumSelect}>
            ✕
          </button>
        </div>
      ) : (
      <div className="note-toolbar" aria-label="Formatting">
        <button className={focusedType === "h1" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setBlockType("h1")}>H1</button>
        <button className={focusedType === "h2" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setBlockType("h2")}>H2</button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => format("bold")} aria-label="Bold"><b>B</b></button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => format("italic")} aria-label="Italic"><i>I</i></button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => format("underline")} aria-label="Underline"><u>U</u></button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => format("strikeThrough")} aria-label="Strikethrough"><s>S</s></button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => format("hiliteColor", "#f59e0b")} aria-label="Highlight">🖍</button>
        <button className={focusedType === "bullet" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setBlockType("bullet")} aria-label="Bullet list">• List</button>
        <button className={focusedType === "number" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setBlockType("number")} aria-label="Numbered list">1. List</button>
        <button className={focusedType === "check" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setBlockType("check")} aria-label="Checklist">☑ Task</button>
        <button className={focusedType === "quote" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setBlockType("quote")} aria-label="Quote">❝</button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={insertDivider} aria-label="Divider">—</button>
        <button className={focusedType === "ledger" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => insertStructured("ledger")}>🧾 စာရင်း</button>
        <button className={focusedType === "hr" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => insertStructured("hr")}>👥 HR</button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={onAttachClick}>📎 File</button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={onVoiceClick} className={listening ? "active" : ""}>{listening ? "● နားထောင်နေသည်" : "🎙 Voice"}</button>
      </div>
      )}
    </div>
  );
}
