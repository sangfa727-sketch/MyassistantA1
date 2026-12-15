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
