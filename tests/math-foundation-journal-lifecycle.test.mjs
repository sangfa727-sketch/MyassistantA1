import test from "node:test";
import assert from "node:assert/strict";
import { replayJournalLifecycle } from "../lib/math-foundation/journal-lifecycle.mjs";

const entry = {
  entryId: "JE-100", date: "2026-12-01", description: "Cash sale",
  lines: [
    { accountCode: "1000", accountName: "Cash", accountType: "asset", debit: "105", credit: "0" },
    { accountCode: "4000", accountName: "Sales", accountType: "revenue", debit: "0", credit: "100" },
    { accountCode: "2100", accountName: "Tax payable", accountType: "liability", debit: "0", credit: "5" }
  ]
};
const event = (eventId, sequence, occurredAt, journalId, type, payload = {}) =>
  ({ eventId, sequence, occurredAt, journalId, type, payload });

test("journal lifecycle replays draft, post and balanced reversal as immutable entries", () => {
  const result = replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry }),
    event("EV-2", 2, "2026-12-01T10:01:00Z", "JE-100", "journal-posted"),
    event("EV-3", 3, "2026-12-02T09:00:00Z", "JE-100", "journal-reversed", {
      reversalEntryId: "JE-101", date: "2026-12-02", description: "Reverse cash sale"
    })
  ] });
  assert.equal(result.journalCount, 2);
  assert.equal(result.reversedCount, 1);
  assert.equal(result.postedCount, 1);
  const original = result.journals.find(item => item.journalId === "JE-100");
  const reversal = result.journals.find(item => item.journalId === "JE-101");
  assert.equal(original.status, "reversed");
  assert.equal(reversal.status, "posted");
  assert.equal(reversal.reversalOf, "JE-100");
  assert.deepEqual(reversal.entry.lines.map(line => [line.debit, line.credit]), [
    ["0", "105"], ["100", "0"], ["5", "0"]
  ]);
  assert.equal(reversal.entry.totalDebits, "105");
  assert.equal(reversal.entry.totalCredits, "105");
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.journals));
});

test("a draft journal can be voided with a reason but cannot be posted afterward", () => {
  const result = replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry }),
    event("EV-2", 2, "2026-12-01T10:01:00Z", "JE-100", "journal-voided", { reason: "Duplicate draft" })
  ] });
  assert.equal(result.voidedCount, 1);
  assert.equal(result.journals[0].voidReason, "Duplicate draft");
  assert.throws(() => replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry }),
    event("EV-2", 2, "2026-12-01T10:01:00Z", "JE-100", "journal-voided", { reason: "Duplicate" }),
    event("EV-3", 3, "2026-12-01T10:02:00Z", "JE-100", "journal-posted")
  ] }), { code: "JOURNAL_INVALID_POST_TRANSITION" });
});

test("posting is required before reversal and a journal cannot be posted twice", () => {
  assert.throws(() => replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry }),
    event("EV-2", 2, "2026-12-01T10:01:00Z", "JE-100", "journal-reversed", {
      reversalEntryId: "JE-101", date: "2026-12-02"
    })
  ] }), { code: "JOURNAL_INVALID_REVERSE_TRANSITION" });
  assert.throws(() => replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry }),
    event("EV-2", 2, "2026-12-01T10:01:00Z", "JE-100", "journal-posted"),
    event("EV-3", 3, "2026-12-01T10:02:00Z", "JE-100", "journal-posted")
  ] }), { code: "JOURNAL_INVALID_POST_TRANSITION" });
});

test("lifecycle rejects duplicate event IDs, sequence gaps in reverse order and non-chronological timestamps", () => {
  const created = event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry });
  assert.throws(() => replayJournalLifecycle({ events: [created, { ...created, sequence: 2 }] }), { code: "DUPLICATE_JOURNAL_LIFECYCLE_EVENT" });
  assert.throws(() => replayJournalLifecycle({ events: [
    created, event("EV-2", 2, "2026-12-01T09:59:00Z", "JE-100", "journal-posted")
  ] }), { code: "NON_CHRONOLOGICAL_JOURNAL_LIFECYCLE" });
  assert.throws(() => replayJournalLifecycle({ events: [
    created, event("EV-2", 1, "2026-12-01T10:01:00Z", "JE-100", "journal-posted")
  ] }), { code: "NON_MONOTONIC_JOURNAL_LIFECYCLE_SEQUENCE" });
});

test("lifecycle rejects sparse events, unknown fields, missing journals and malformed reversal IDs", () => {
  assert.throws(() => replayJournalLifecycle({ events: new Array(1) }), { code: "INVALID_JOURNAL_LIFECYCLE_EVENT" });
  assert.throws(() => replayJournalLifecycle({ events: [ { ...event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry }), extra: true } ] }), { code: "UNEXPECTED_JOURNAL_LIFECYCLE_FIELD" });
  assert.throws(() => replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-404", "journal-posted")
  ] }), { code: "JOURNAL_LIFECYCLE_NOT_FOUND" });
  assert.throws(() => replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry }),
    event("EV-2", 2, "2026-12-01T10:01:00Z", "JE-100", "journal-posted"),
    event("EV-3", 3, "2026-12-01T10:02:00Z", "JE-100", "journal-reversed", { reversalEntryId: "JE-100", date: "2026-12-02" })
  ] }), { code: "INVALID_JOURNAL_REVERSAL_ID" });
});

test("replay snapshots do not retain mutable references to caller journal payloads", () => {
  const source = structuredClone(entry);
  const result = replayJournalLifecycle({ events: [
    event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry: source })
  ] });
  source.lines[0].debit = "999999";
  assert.equal(result.journals[0].entry.lines[0].debit, "105");
  assert.equal(result.events[0].payload.entry.lines[0].debit, "105");
  assert.ok(Object.isFrozen(result.events[0].payload.entry.lines));
});

test("lifecycle rejects symbol and accessor properties on event envelopes", () => {
  const symbolEvent = event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry });
  symbolEvent[Symbol("hidden")] = true;
  assert.throws(() => replayJournalLifecycle({ events: [symbolEvent] }), { code: "INVALID_JOURNAL_LIFECYCLE_FIELD" });
  const accessorEvent = event("EV-1", 1, "2026-12-01T10:00:00Z", "JE-100", "journal-created", { entry });
  Object.defineProperty(accessorEvent, "sequence", { enumerable: true, get() { throw new Error("getter executed"); } });
  assert.throws(() => replayJournalLifecycle({ events: [accessorEvent] }), { code: "INVALID_JOURNAL_LIFECYCLE_FIELD" });
});
