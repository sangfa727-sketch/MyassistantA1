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
  normalizeDateInput,
  normalizeTimeInput,
  extractLedgerBlock,
  parseHr,
  serializeHr,
  summarizeHr,
  hrEntryHours,
  hrToTsv,
  hrToCsv,
  extractHrBlock,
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

test("forgiving date and time entry normalize for sheet cells", () => {
  assert.equal(normalizeDateInput("20261216"), "2026-12-16");
  assert.equal(normalizeDateInput("16/12/2026"), "2026-12-16");
  assert.equal(normalizeDateInput("2026-12-16"), "2026-12-16");
  assert.equal(normalizeTimeInput("9"), "09:00");
  assert.equal(normalizeTimeInput("930"), "09:30");
  assert.equal(normalizeTimeInput("17.5"), "17:05");
  assert.equal(normalizeTimeInput(""), "");
});

test("AI-written ledger block extracts normalized, junk rejected", () => {
  const reply = "စာရင်းရေးပေးထားပါတယ်\n```ledger\n@opening|1000\n2026-12-16|sale|ဆန်ရောင်း|250000\n```";
  assert.equal(extractLedgerBlock(reply), "@opening|1000\n2026-12-16|sale|ဆန်ရောင်း|250000");
  assert.equal(extractLedgerBlock("no table here"), null);
  assert.equal(extractLedgerBlock("```ledger\n@opening|0\n```"), null);
});

test("HR hours: break deducted, overtime split, overnight shift", () => {
  const day = hrEntryHours({ date: "2026-12-16", name: "အောင်", clockIn: "09:00", clockOut: "18:00", breakMinutes: "60", note: "" }, 8);
  assert.equal(day.worked, 8);
  assert.equal(day.overtime, 0);
  const long = hrEntryHours({ date: "2026-12-16", name: "အောင်", clockIn: "09:00", clockOut: "19:30", breakMinutes: "30", note: "" }, 8);
  assert.equal(long.worked, 10);
  assert.equal(long.regular, 8);
  assert.equal(long.overtime, 2);
  const night = hrEntryHours({ date: "2026-12-16", name: "အောင်", clockIn: "22:00", clockOut: "06:00", breakMinutes: "0", note: "" }, 8);
  assert.equal(night.worked, 8);
  const incomplete = hrEntryHours({ date: "2026-12-16", name: "အောင်", clockIn: "09:00", clockOut: "", breakMinutes: "", note: "" }, 8);
  assert.equal(incomplete.complete, false);
});

test("HR salary: daily prorated + OT, monthly divided by workdays, hourly", () => {
  const text = [
    "@standard|8",
    "@otrate|1.5",
    "@workdays|26",
    "@salary|အောင်အောင်|daily|20000",
    "@salary|မေမေ|monthly|520000",
    "@salary|ကိုကို|hourly|3000",
    "2026-12-15|အောင်အောင်|09:00|19:00|60|", // 9h = 8 + 1 OT -> 20000 + 2500*1.5
    "2026-12-16|အောင်အောင်|09:00|13:00|0|", // 4h half day -> 10000
    "2026-12-16|မေမေ|09:00|17:00|0|", // 8h -> 520000/26 = 20000
    "2026-12-16|ကိုကို|09:00|18:00|60|", // 8h -> 24000
  ].join("\n");
  const parsed = parseHr(text);
  assert.equal(parsed.entries.length, 4);
  assert.equal(parsed.salaries.length, 3);
  const summary = summarizeHr(parsed.settings, parsed.salaries, parsed.entries);
  const byName = Object.fromEntries(summary.employees.map((e) => [e.name, e]));
  assert.equal(byName["အောင်အောင်"].days, 2);
  assert.equal(byName["အောင်အောင်"].workedHours, 13);
  assert.equal(byName["အောင်အောင်"].overtimeHours, 1);
  assert.equal(byName["အောင်အောင်"].pay, 23750 + 10000);
  assert.equal(byName["မေမေ"].pay, 20000);
  assert.equal(byName["ကိုကို"].pay, 24000);
  assert.equal(summary.totalPay, 33750 + 20000 + 24000);
  // round-trip keeps every line readable
  assert.equal(serializeHr(parsed.settings, parsed.salaries, parsed.entries), text);
});

test("HR copy text has attendance rows and salary summary", () => {
  const parsed = parseHr("@salary|အောင်အောင်|daily|20000\n2026-12-16|အောင်အောင်|09:00|17:30|30|ပုံမှန်");
  const tsv = hrToTsv(parsed.settings, parsed.salaries, parsed.entries);
  assert.match(tsv, /2026-12-16\tအောင်အောင်\t09:00\t17:30\t30\t8\t0\tပုံမှန်/);
  assert.match(tsv, /အောင်အောင်\tနေ့စာ\t20000\t1\t8\t0\t20000/);
  assert.match(hrToCsv(parsed.settings, parsed.salaries, parsed.entries), /"2026-12-16","အောင်အောင်"/);
  const extracted = extractHrBlock("ရေးပေးထားပါတယ်\n```hr\n@salary|မေမေ|monthly|600000\n2026-12-16|မေမေ|9|17|0|\n```");
  assert.match(extracted, /2026-12-16\|မေမေ\|09:00\|17:00\|0\|/);
  assert.equal(extractHrBlock("nothing"), null);
});

test("hr block round-trips through note blocks beside prose", () => {
  const md = "ဒီလ ဝန်ထမ်းစာရင်း\n\n```hr\n@standard|8\n@otrate|1.5\n@workdays|26\n@salary|အောင်အောင်|daily|20000\n2026-12-16|အောင်အောင်|09:00|17:00|0|\n```\n\nမှတ်ချက်";
  const blocks = parseNoteBlocks(md);
  assert.deepEqual(blocks.map((b) => b.type), ["p", "p", "hr", "p", "p"]);
  assert.equal(serializeNoteBlocks(blocks), md);
});
