import { MathFoundationError } from "./decimal.mjs";
import { createJournalEntry } from "./accounting.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const EVENT_TYPES = new Set(["journal-created", "journal-posted", "journal-voided", "journal-reversed"]);
const EVENT_FIELDS = new Set(["eventId", "sequence", "occurredAt", "journalId", "type", "payload"]);

function validateTimestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    fail("INVALID_JOURNAL_EVENT_TIMESTAMP", "occurredAt must be an ISO-8601 timestamp with an explicit timezone.");
  }
  const datePart = value.slice(0, 10);
  const calendarDate = new Date(datePart + "T00:00:00.000Z");
  if (Number.isNaN(calendarDate.valueOf()) || calendarDate.toISOString().slice(0, 10) !== datePart) {
    fail("INVALID_JOURNAL_EVENT_TIMESTAMP", "occurredAt must contain a real calendar date.");
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) fail("INVALID_JOURNAL_EVENT_TIMESTAMP", "occurredAt must be a valid timestamp.");
  return timestamp;
}

function onlyFields(value, allowed, label) {
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") fail("INVALID_JOURNAL_LIFECYCLE_FIELD", label + " cannot contain symbol properties.");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      fail("INVALID_JOURNAL_LIFECYCLE_FIELD", label + " must contain enumerable data properties only.");
    }
    if (!allowed.has(key)) fail("UNEXPECTED_JOURNAL_LIFECYCLE_FIELD", "Unexpected " + label + " field: " + key + ".");
  }
}

/**
 * Reconstruct an append-only accounting journal lifecycle.
 * This is deterministic in-memory replay only; durable append, locking,
 * idempotency across processes, authorization and period controls belong to storage/API layers.
 */
export function replayJournalLifecycle(input = {}) {
  if (!plain(input)) fail("INVALID_JOURNAL_LIFECYCLE_INPUT", "Input must be a plain object.");
  onlyFields(input, new Set(["events"]), "input");
  const { events } = input;
  if (!Array.isArray(events) || events.length < 1 || events.length > 10000) {
    fail("INVALID_JOURNAL_LIFECYCLE_EVENTS", "Provide 1 to 10,000 lifecycle events.");
  }

  const eventIds = new Set();
  const journals = new Map();
  const normalizedEvents = [];
  let previousSequence = 0;
  let previousTimestamp = -Infinity;

  for (let index = 0; index < events.length; index += 1) {
    if (!Object.hasOwn(events, index)) fail("INVALID_JOURNAL_LIFECYCLE_EVENT", "Events cannot be sparse.");
    const event = events[index];
    if (!plain(event)) fail("INVALID_JOURNAL_LIFECYCLE_EVENT", "Each event must be a plain object.");
    onlyFields(event, EVENT_FIELDS, "event");
    for (const field of EVENT_FIELDS) if (!Object.hasOwn(event, field)) {
      fail("MISSING_JOURNAL_LIFECYCLE_FIELD", "Missing event field: " + field + ".");
    }
    const { eventId, sequence, occurredAt, journalId, type, payload } = event;
    if (typeof eventId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(eventId)) {
      fail("INVALID_JOURNAL_LIFECYCLE_EVENT_ID", "eventId must be a 1-128 character safe identifier.");
    }
    if (eventIds.has(eventId)) fail("DUPLICATE_JOURNAL_LIFECYCLE_EVENT", "Duplicate lifecycle eventId.");
    eventIds.add(eventId);
    if (!Number.isSafeInteger(sequence) || sequence <= previousSequence) {
      fail("NON_MONOTONIC_JOURNAL_LIFECYCLE_SEQUENCE", "Event sequence values must be strictly increasing safe integers.");
    }
    previousSequence = sequence;
    const timestamp = validateTimestamp(occurredAt);
    if (timestamp < previousTimestamp) fail("NON_CHRONOLOGICAL_JOURNAL_LIFECYCLE", "Event timestamps cannot move backward.");
    previousTimestamp = timestamp;
    if (typeof journalId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(journalId)) {
      fail("INVALID_JOURNAL_LIFECYCLE_ID", "journalId must be a 1-64 character safe identifier.");
    }
    if (!EVENT_TYPES.has(type)) fail("INVALID_JOURNAL_LIFECYCLE_EVENT_TYPE", "Unsupported journal lifecycle event type.");
    if (!plain(payload)) fail("INVALID_JOURNAL_LIFECYCLE_PAYLOAD", "payload must be a plain object.");

    let journal = journals.get(journalId);
    if (type === "journal-created") {
      if (journal) fail("DUPLICATE_JOURNAL_LIFECYCLE_CREATE", "A journal can be created only once.");
      onlyFields(payload, new Set(["entry"]), "create payload");
      if (!Object.hasOwn(payload, "entry")) fail("MISSING_JOURNAL_LIFECYCLE_FIELD", "Create event requires payload.entry.");
      const entry = createJournalEntry(payload.entry);
      if (entry.entryId !== journalId) fail("JOURNAL_LIFECYCLE_ID_MISMATCH", "journalId must match payload.entry.entryId.");
      journal = { entry, status: "draft", createdAt: occurredAt, postedAt: null, voidedAt: null, voidReason: null, reversedAt: null, reversalOf: null };
      journals.set(journalId, journal);
    } else {
      if (!journal) fail("JOURNAL_LIFECYCLE_NOT_FOUND", "Lifecycle event references a journal that has not been created.");
      if (journal.status !== "draft" && type === "journal-voided") {
        fail("JOURNAL_CANNOT_BE_VOIDED", "Only a draft journal can be voided.");
      }
      if (type === "journal-posted") {
        onlyFields(payload, new Set(), "post payload");
        if (journal.status !== "draft") fail("JOURNAL_INVALID_POST_TRANSITION", "Only a draft journal can be posted.");
        journal.status = "posted";
        journal.postedAt = occurredAt;
      } else if (type === "journal-voided") {
        onlyFields(payload, new Set(["reason"]), "void payload");
        if (journal.status !== "draft") fail("JOURNAL_CANNOT_BE_VOIDED", "Only a draft journal can be voided.");
        if (typeof payload.reason !== "string" || !payload.reason.trim() || payload.reason.length > 250) {
          fail("INVALID_JOURNAL_VOID_REASON", "Void reason must contain 1-250 characters.");
        }
        journal.status = "voided";
        journal.voidedAt = occurredAt;
        journal.voidReason = payload.reason.trim();
      } else if (type === "journal-reversed") {
        onlyFields(payload, new Set(["reversalEntryId", "date", "description"]), "reversal payload");
        if (journal.status !== "posted") fail("JOURNAL_INVALID_REVERSE_TRANSITION", "Only a posted journal can be reversed.");
        const { reversalEntryId, date, description } = payload;
        if (typeof reversalEntryId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(reversalEntryId) ||
            reversalEntryId === journalId || journals.has(reversalEntryId)) {
          fail("INVALID_JOURNAL_REVERSAL_ID", "reversalEntryId must be unique and different from the original journal.");
        }
        const reversal = createJournalEntry({
          entryId: reversalEntryId,
          date,
          description: typeof description === "string" && description.trim()
            ? description
            : "Reversal of " + journalId,
          lines: journal.entry.lines.map(line => ({
            accountCode: line.accountCode, accountName: line.accountName, accountType: line.accountType,
            debit: line.credit, credit: line.debit
          }))
        });
        journal.status = "reversed";
        journal.reversedAt = occurredAt;
        journals.set(reversalEntryId, {
          entry: reversal, status: "posted", createdAt: occurredAt, postedAt: occurredAt,
          voidedAt: null, voidReason: null, reversedAt: null, reversalOf: journalId
        });
      }
    }

    const safePayload = type === "journal-created" ? { entry: journal.entry } : { ...payload };\n    normalizedEvents.push(freeze({ eventId, sequence, occurredAt, journalId, type, payload: freeze(safePayload) }));
  }

  const snapshots = [...journals.entries()].map(([id, state]) => freeze({
    journalId: id, entry: state.entry, status: state.status, createdAt: state.createdAt,
    postedAt: state.postedAt, voidedAt: state.voidedAt, voidReason: state.voidReason,
    reversedAt: state.reversedAt, reversalOf: state.reversalOf
  })).sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.journalId.localeCompare(b.journalId));

  return freeze({
    ok: true, method: "append-only-deterministic-accounting-journal-lifecycle-replay",
    eventCount: normalizedEvents.length, journalCount: snapshots.length,
    draftCount: snapshots.filter(item => item.status === "draft").length,
    postedCount: snapshots.filter(item => item.status === "posted").length,
    voidedCount: snapshots.filter(item => item.status === "voided").length,
    reversedCount: snapshots.filter(item => item.status === "reversed").length,
    journals: freeze(snapshots), events: freeze(normalizedEvents),
    policy: freeze({
      transitions: "draft -> posted; draft -> voided; posted -> reversed. Posted entries are never edited or deleted.",
      reversal: "Reversal creates a separate balanced posted journal with every debit and credit side swapped.",
      replay: "Duplicate event IDs, duplicate journal creation, invalid transitions, non-monotonic sequence and non-chronological timestamps are rejected.",
      persistence: "Pure in-memory replay only. Durable append, transactional sequence allocation, cross-process idempotency, authorization, period close and audit retention are not implemented."
    }),
    trace: freeze(["validate-event-envelope", "enforce-sequence-and-chronology", "replay-draft-post-void-reverse-transitions", "generate-compensating-reversal-entry", "freeze-journal-snapshots"])
  });
}
