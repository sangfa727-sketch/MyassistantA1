import test from "node:test";
import assert from "node:assert/strict";
import { prepareLedger } from "../lib/accountant-ledger.mjs";

test("prepareLedger computes exact totals deterministically", () => {
  const prepared = prepareLedger({
    title: "ဒီဇင်ဘာ စာရင်း",
    openingBalance: 100000,
    entries: [
      { date: "2026-12-01", type: "sale", description: "ဆန်ရောင်း", amount: 250000 },
      { date: "2026-12-02", type: "purchase", description: "ဆန်ဝယ်", amount: "180,000" },
      { date: "2026-12-03", type: "expense", description: "မီးဖိုး", amount: 30000 },
    ],
  });
  assert.equal(prepared.summary.inflow, 250000);
  assert.equal(prepared.summary.outflow, 210000);
  assert.equal(prepared.summary.net, 40000);
  assert.equal(prepared.summary.balance, 140000);
  assert.equal(prepared.entries[1].amount, "180000");
});

test("prepareLedger rejects invented or malformed entries", () => {
  assert.throws(() => prepareLedger({ title: "x", entries: [] }), /at least one entry/);
  assert.throws(
    () => prepareLedger({ entries: [{ type: "profit", description: "a", amount: 1 }] }),
    /invalid type/
  );
  assert.throws(
    () => prepareLedger({ entries: [{ type: "sale", description: "a", amount: 0 }] }),
    /positive amount/
  );
  assert.throws(
    () => prepareLedger({ entries: [{ type: "sale", description: "", amount: 5 }] }),
    /description/
  );
});

test("prepareLedger defaults missing date to today and cleans fields", () => {
  const prepared = prepareLedger({
    entries: [{ type: "income", description: " လစာ|bonus ", amount: "၅၀၀၀၀" }],
  });
  assert.match(prepared.entries[0].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(prepared.entries[0].description, "လစာ bonus");
  assert.equal(prepared.entries[0].amount, "50000");
  assert.equal(prepared.title, "စာရင်း");
});
