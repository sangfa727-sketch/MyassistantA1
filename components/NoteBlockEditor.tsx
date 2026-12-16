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
  LEDGER_TYPES,
  evaluateNoteCalculations,
  formatNumber,
  ledgerToCsv,
  ledgerToTsv,
  ledgerToday,
  parseLedger,
  parseNoteBlocks,
  serializeLedger,
  serializeNoteBlocks,
  summarizeLedger,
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

function LedgerBlock({ text, onChange, onRemove }: { text: string; onChange: (text: string) => void; onRemove: () => void }) {
  const initial = parseLedger(text);
  const [opening, setOpening] = useState(String(initial.openingBalance || ""));
  const [rows, setRows] = useState<LedgerRow[]>(() => withRowIds(initial.entries));
  const [copied, setCopied] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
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
      date: ledgerToday(),
      type: rows[rows.length - 1]?.type || "expense",
      description: "",
      amount: "",
    };
    update(opening, [...rows, row]);
    setFocusRowId(row.rowId);
  }

  async function copyLedger() {
    const tsv = ledgerToTsv(opening, rows);
    try {
      await navigator.clipboard.writeText(tsv);
    } catch {
      const area = document.createElement("textarea");
      area.value = tsv;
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

  function downloadCsv() {
    const blob = new Blob(["\ufeff" + ledgerToCsv(opening, rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `a1-ledger-${ledgerToday()}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  return (
    <section className="note-ledger" aria-label="စာရင်းဇယား">
      <header className="note-ledger-head">
        <div>
          <strong>🧾 စာရင်းဇယား</strong>
          <small>ဝင်ငွေ • ထွက်ငွေ • အဝယ် • အရောင်း • အသုံးစရိတ်</small>
        </div>
        <div className="note-ledger-actions">
          <button type="button" onClick={() => void copyLedger()}>{copied ? "✓ Copy ပြီးပြီ" : "⧉ Copy"}</button>
          <button type="button" onClick={downloadCsv}>CSV</button>
          {confirmRemove ? (
            <>
              <button type="button" className="danger" onClick={onRemove}>ဖျက်မယ်</button>
              <button type="button" onClick={() => setConfirmRemove(false)}>မဖျက်ပါ</button>
            </>
          ) : (
            <button type="button" className="icon" aria-label="စာရင်းဇယား ဖျက်မယ်" onClick={() => setConfirmRemove(true)}>×</button>
          )}
        </div>
      </header>

      <div className="note-ledger-summary" aria-live="polite">
        <label>
          <span>အစလက်ကျန်</span>
          <input
            value={opening}
            onChange={(e) => update(e.target.value, rows)}
            inputMode="decimal"
            placeholder="0"
            aria-label="အစလက်ကျန်"
          />
        </label>
        <div><span>ဝင်ငွေစုစုပေါင်း</span><strong className="in">+{formatNumber(summary.inflow)}</strong></div>
        <div><span>ထွက်ငွေစုစုပေါင်း</span><strong className="out">−{formatNumber(summary.outflow)}</strong></div>
        <div className="balance"><span>လက်ကျန်</span><strong>{formatNumber(summary.balance)}</strong></div>
      </div>

      <div className="note-ledger-breakdown" aria-label="အမျိုးအစားအလိုက် စုစုပေါင်း">
        {LEDGER_TYPES.map((type) => (
          <span key={type.id} className={type.direction > 0 ? "in" : "out"}>
            {type.labelMy} <b>{formatNumber(summary.totals[type.id])}</b>
          </span>
        ))}
      </div>

      <div className="note-ledger-rows">
        {rows.length === 0 && (
          <p className="note-ledger-empty">စာရင်း မရှိသေးပါ။ အောက်က ခလုတ်နှိပ်ပြီး ပထမတစ်ကြောင်း စဖြည့်ပါ။</p>
        )}
        {rows.map((row) => (
          <article key={row.rowId} className="note-ledger-row">
            <div className="note-ledger-row-top">
              <input
                className="note-ledger-date"
                value={row.date}
                onChange={(e) => patchRow(row.rowId, { date: e.target.value })}
                inputMode="numeric"
                placeholder="YYYY-MM-DD"
                aria-label="ရက်စွဲ"
              />
              <div className="note-ledger-types" aria-label="အမျိုးအစား">
                {LEDGER_TYPES.map((type) => (
                  <button
                    key={type.id}
                    type="button"
                    aria-pressed={row.type === type.id}
                    className={`${row.type === type.id ? "active" : ""} ${type.direction > 0 ? "in" : "out"}`}
                    onClick={() => patchRow(row.rowId, { type: type.id as LedgerTypeId })}
                  >
                    {type.labelMy}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="note-ledger-delete"
                aria-label="ဒီစာရင်းကြောင်း ဖျက်မယ်"
                onClick={() => update(opening, rows.filter((r) => r.rowId !== row.rowId))}
              >
                ×
              </button>
            </div>
            <div className="note-ledger-row-main">
              <input
                ref={(el) => {
                  if (el && focusRowId === row.rowId) {
                    el.focus();
                    setFocusRowId(null);
                  }
                }}
                value={row.description}
                onChange={(e) => patchRow(row.rowId, { description: e.target.value })}
                placeholder="အကြောင်းအရာ — ဥပမာ ဆန်ရောင်း"
                aria-label="အကြောင်းအရာ"
              />
              <label className="note-ledger-amount">
                <span>Ks</span>
                <input
                  value={row.amount}
                  onChange={(e) => patchRow(row.rowId, { amount: e.target.value })}
                  inputMode="decimal"
                  placeholder="0"
                  aria-label="ပမာဏ"
                />
              </label>
            </div>
          </article>
        ))}
      </div>

      <button type="button" className="note-ledger-add" onClick={addRow}>＋ စာရင်းထည့်မယ်</button>
    </section>
  );
}

export default function NoteBlockEditor({ content, onChange, onAttachClick, onVoiceClick, listening, registerInsertText, autoFocus }: Props) {
  const [blocks, setBlocks] = useState<NoteBlock[]>(() => parseNoteBlocks(content));
  const [focusedId, setFocusedId] = useState<string | null>(null);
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
      line += (b.type === "code" || b.type === "ledger") ? b.text.split("\n").length + 2 : 1;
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

  function handleInput(block: NoteBlock) {
    const el0 = refs.current.get(block.id);
    if (el0 && !(el0.textContent || "").trim() && el0.innerHTML !== "") el0.innerHTML = "";
    const next = syncBlockText(block.id);
    // Markdown shortcuts typed at line start become styled blocks, so the
    // user never sees raw symbols: "1. " numbered, "- " bullet,
    // "- [ ] " checklist, "# " heading, "> " quote. Convert only when the
    // cursor sits right after the prefix+space that was just typed.
    const meNow = next.find((b) => b.id === block.id);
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
      line += (b.type === "code" || b.type === "ledger") ? b.text.split("\n").length + 2 : 1;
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
    if (prev.type === "ledger") {
      // Structured ledger rows are edited in their own fields; never merge
      // following prose into the ledger storage text.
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
    if (!me || me.type === "ledger") return;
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

  function insertLedger() {
    const id = focusedId || blocksRef.current[blocksRef.current.length - 1]?.id;
    const current = id ? syncBlockText(id) : blocksRef.current;
    const index = id ? current.findIndex((b) => b.id === id) : current.length - 1;
    const ledger = newBlock("ledger", serializeLedger(0, []));
    const fresh = newBlock("p");
    const focused = current[index];
    if (focused && focused.type === "p" && !focused.text.trim()) {
      emit([...current.slice(0, index), ledger, fresh, ...current.slice(index + 1)]);
    } else {
      emit([...current.slice(0, index + 1), ledger, fresh, ...current.slice(index + 1)]);
    }
    setFocusedId(ledger.id);
  }

  // Voice dictation appends into the focused (or last) block.
  useEffect(() => {
    registerInsertText((text: string) => {
      const current = blocksRef.current;
      const target = current.find((b) => b.id === focusedId && b.type !== "ledger" && b.type !== "divider") || [...current].reverse().find((b) => b.type !== "divider" && b.type !== "ledger");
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
    const first = blocksRef.current.find((b) => b.type !== "divider" && b.type !== "ledger");
    if (first) focusBlock(first.id, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focusedType = blocks.find((b) => b.id === focusedId)?.type;
  let numberCounter = 0;

  return (
    <div className="note-blocks-wrap">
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
                contentEditable
                suppressContentEditableWarning
                data-placeholder={placeholder}
                onFocus={() => setFocusedId(block.id)}
                onInput={() => handleInput(block)}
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
        <button className={focusedType === "ledger" ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={insertLedger}>🧾 စာရင်း</button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={onAttachClick}>📎 File</button>
        <button onMouseDown={(e) => e.preventDefault()} onClick={onVoiceClick} className={listening ? "active" : ""}>{listening ? "● နားထောင်နေသည်" : "🎙 Voice"}</button>
      </div>
    </div>
  );
}
