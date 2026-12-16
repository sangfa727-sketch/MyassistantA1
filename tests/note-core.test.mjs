import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateNoteCalculations,
  extractTasks,
  toggleTaskLine,
  extractInternalLinks,
  searchNotes,
  relatedNotes,
  formatNumber,
  reminderAtOffset,
  reminderPresets,
  parseLedger,
  serializeLedger,
  summarizeLedger,
  ledgerToTsv,
  ledgerToCsv,
  parseNoteBlocks,
  serializeNoteBlocks,
} from "../lib/note-core.mjs";

test("12-5= calculates inline", () => {
  const [r] = evaluateNoteCalculations("12-5=");
  assert.equal(r.value, 7);
  assert.equal(r.display, "7");
});

test("Burmese digits and symbols calculate", () => {
  const [r] = evaluateNoteCalculations("၁၂−၅=");
  assert.equal(r.value, 7);
  const [m] = evaluateNoteCalculations("1,200×3=");
  assert.equal(m.display, "3,600");
});

test("named values and totals work across lines", () => {
  const results = evaluateNoteCalculations("rent = 500000\nfood = 200000\nrent+food=\ntotal=");
  const byExpr = Object.fromEntries(results.map((r) => [r.expression, r.value]));
  assert.equal(byExpr["rent+food"], 700000);
  assert.equal(results.at(-1).isTotal, true);
  assert.equal(results.at(-1).value, 700000);
});

test("prose with equals is not calculated", () => {
  assert.equal(evaluateNoteCalculations("name = Aung Aung\nhello world").length, 0);
});

test("percent postfix and parentheses", () => {
  const [r] = evaluateNoteCalculations("(200+50)*10%=");
  assert.equal(r.value, 25);
});

test("tasks extract and toggle", () => {
  const content = "- [ ] buy rice\n- [x] call shop\nplain";
  assert.deepEqual(extractTasks(content).map((t) => t.done), [false, true]);
  assert.match(toggleTaskLine(content, 0), /\[x\] buy rice/);
});

test("internal links, search ranking, related notes", () => {
  assert.deepEqual(extractInternalLinks("see [[Business Plan]] and [[Business Plan]]"), ["Business Plan"]);
  const notes = [
    { id: "1", title: "Business Plan", content: "profit growth", tags: ["shop"], categoryId: "c1", updatedAt: 2 },
    { id: "2", title: "Shopping", content: "business supplies", tags: [], categoryId: "c2", updatedAt: 3 },
    { id: "3", title: "Other", content: "nothing", tags: ["shop"], categoryId: "c1", updatedAt: 1 },
  ];
  assert.equal(searchNotes(notes, "business")[0].note.id, "1");
  assert.equal(relatedNotes(notes[0], notes)[0].id, "3");
});

test("formatNumber groups thousands", () => {
  assert.equal(formatNumber(1234567.5), "1,234,567.5");
});

test("edited answered line recomputes and flags stale answer", async () => {
  const { evaluateNoteCalculations: ev } = await import("../lib/note-core.mjs");
  const [r] = ev("12+3+5= 15");
  assert.equal(r.value, 20);
  assert.equal(r.answered, true);
  assert.equal(r.stale, true);
  const [ok] = ev("12+3= 15");
  assert.equal(ok.stale, false);
  // assignment still a variable, not an answered calculation
  const results = ev("rent = 500000\nrent*2=");
  assert.equal(results.at(-1).value, 1000000);
});

test("blocks parse and serialize round-trip without visible symbols in model", async () => {
  const { parseNoteBlocks, serializeNoteBlocks } = await import("../lib/note-core.mjs");
  const md = "## လုပ်စရာများ\n- [ ] တစ်ခု\n- [x] ပြီးပြီ\n1. ပထမ\n2. ဒုတိယ\n- bullet\n\nစာပိုဒ်";
  const blocks = parseNoteBlocks(md);
  assert.deepEqual(blocks.map((b) => b.type), ["h2", "check", "check", "number", "number", "bullet", "p", "p"]);
  assert.equal(blocks[1].text, "တစ်ခု");
  assert.equal(serializeNoteBlocks(blocks), md);
  // renumbering after inserting a numbered item
  blocks.splice(4, 0, { id: "x", type: "number", text: "အသစ်" });
  assert.match(serializeNoteBlocks(blocks), /1\. ပထမ\n2\. အသစ်\n3\. ဒုတိယ/);
});

test("reminder presets are in the future and labelled in Burmese", () => {
  const morning = new Date(2026, 11, 16, 9, 30).getTime();
  const presets = reminderPresets(morning);
  assert.equal(presets.length, 5);
  for (const p of presets) assert.ok(p.at > morning, p.id);
  assert.equal(presets[0].at, morning + 60 * 60 * 1000);
  const tonight = new Date(presets[1].at);
  assert.equal(tonight.getHours(), 20);
  assert.equal(tonight.getDate(), 16);
  const tomorrow = new Date(presets[2].at);
  assert.equal(tomorrow.getDate(), 17);
  assert.equal(tomorrow.getHours(), 9);
  // Late at night, "tonight 8pm" rolls to tomorrow evening.
  const late = new Date(2026, 11, 16, 22, 15).getTime();
  const rolled = new Date(reminderPresets(late)[1].at);
  assert.equal(rolled.getDate(), 17);
  assert.equal(rolled.getHours(), 20);
});

test("reminderAtOffset clamps day/hour/minute", () => {
  const now = new Date(2026, 11, 16, 9, 30).getTime();
  const at = new Date(reminderAtOffset(now, 2, 25, 90));
  assert.equal(at.getDate(), 18);
  assert.equal(at.getHours(), 23);
  assert.equal(at.getMinutes(), 59);
  assert.equal(new Date(reminderAtOffset(now, -3, 9, 0)).getDate(), 16);
});

test("ledger parses, totals by type, and balances with opening amount", () => {
  const text = [
    "@opening|100000",
    "2026-12-16|income|လစာ|500000",
    "2026-12-16|sale|ဆန်ရောင်း|250,000",
    "2026-12-16|purchase|ကုန်ဝယ်|၁၂၀၀၀၀",
    "2026-12-16|expense|မီးဖိုး|30000",
    "2026-12-16|out|ငွေထုတ်|50000",
  ].join("\n");
  const parsed = parseLedger(text);
  assert.equal(parsed.openingBalance, 100000);
  assert.equal(parsed.entries.length, 5);
  const summary = summarizeLedger(parsed.openingBalance, parsed.entries);
  assert.equal(summary.totals.income, 500000);
  assert.equal(summary.totals.sale, 250000);
  assert.equal(summary.totals.purchase, 120000);
  assert.equal(summary.inflow, 750000);
  assert.equal(summary.outflow, 200000);
  assert.equal(summary.balance, 650000);
  assert.equal(serializeLedger(parsed.openingBalance, parsed.entries).includes("2026-12-16|sale|ဆန်ရောင်း|250,000"), true);
});

test("ledger copy text is spreadsheet-friendly TSV and CSV", () => {
  const entries = [
    { date: "2026-12-16", type: "sale", description: "ဆန်, ဆီ", amount: "250000" },
    { date: "2026-12-16", type: "expense", description: "မီးဖိုး", amount: "30000" },
  ];
  const tsv = ledgerToTsv(0, entries);
  assert.match(tsv, /ရက်စွဲ\tအမျိုးအစား\tအကြောင်းအရာ\tပမာဏ/);
  assert.match(tsv, /2026-12-16\tအရောင်း\tဆန်, ဆီ\t250000/);
  assert.match(tsv, /လက်ကျန်\t\t220000/);
  const csv = ledgerToCsv(0, entries);
  assert.match(csv, /"2026-12-16","အရောင်း","ဆန်, ဆီ","250000"/);
});

test("ledger block round-trips through note blocks", () => {
  const md = "## စာရင်းဇယား\n\n```ledger\n@opening|0\n2026-12-16|income|လစာ|500000\n```\n\nမှတ်ချက်";
  const blocks = parseNoteBlocks(md);
  assert.deepEqual(blocks.map((b) => b.type), ["h2", "p", "ledger", "p", "p"]);
  assert.equal(serializeNoteBlocks(blocks), md);
});
