import test from "node:test";
import assert from "node:assert/strict";
import { replayFxPaperJournal } from "../lib/math-foundation/fx-paper-journal.mjs";

const events = [
  { eventId: "evt-1", tradeId: "trade-1", sequence: 1, timestamp: "2026-01-01T00:00:00Z", type: "trade-opened", payload: { direction: "long", symbol: "EURUSD", quantity: "1000", entryPrice: "1.1000", stopPrice: "1.0950", targetPrice: "1.1100", initialRiskCash: "5" } },
  { eventId: "evt-2", tradeId: "trade-1", sequence: 2, timestamp: "2026-01-01T00:01:00Z", type: "trade-updated", payload: { stopPrice: "1.0960" } },
  { eventId: "evt-3", tradeId: "trade-1", sequence: 3, timestamp: "2026-01-01T00:02:00Z", type: "trade-closed", payload: { exitPrice: "1.1080", netPnl: "7.25", exitReason: "take-profit" } }
];

test("replays open-update-close lifecycle into immutable trade views", () => {
  const result = replayFxPaperJournal({ events });
  assert.equal(result.version, "1.39.0");
  assert.equal(result.eventCount, 3);
  assert.equal(result.tradeCount, 1);
  assert.equal(result.openTradeCount, 0);
  assert.equal(result.closedTradeCount, 1);
  assert.equal(result.closedTrades[0].stopPrice, 1.096);
  assert.equal(result.closedTrades[0].netPnl, 7.25);
  assert.equal(result.netRealizedPnl, 7.25);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.trades[0]) && Object.isFrozen(result.events[0].payload));
});

test("supports multiple independent trades and leaves open positions visible", () => {
  const second = { eventId: "evt-4", tradeId: "trade-2", sequence: 4, timestamp: "2026-01-01T00:03:00Z", type: "trade-opened", payload: { direction: "short", quantity: 2, entryPrice: 100, stopPrice: 105, targetPrice: 90, initialRiskCash: 10 } };
  const result = replayFxPaperJournal({ events: [...events.slice(0, 2), second] });
  assert.equal(result.openTradeCount, 1);
  assert.equal(result.openTrades[0].tradeId, "trade-2");
  assert.equal(result.closedTradeCount, 0);
  assert.equal(result.netRealizedPnl, 0);
});

test("is deterministic and does not mutate caller events", () => {
  const copy = structuredClone(events);
  const before = JSON.stringify(copy);
  assert.deepEqual(replayFxPaperJournal({ events: copy }), replayFxPaperJournal({ events: copy }));
  assert.equal(JSON.stringify(copy), before);
});

test("rejects duplicate event IDs and non-monotonic sequences or timestamps", () => {
  assert.throws(() => replayFxPaperJournal({ events: [events[0], { ...events[1], eventId: "evt-1" }] }), { code: "DUPLICATE_FX_JOURNAL_EVENT" });
  assert.throws(() => replayFxPaperJournal({ events: [events[0], { ...events[1], sequence: 1 }] }), { code: "NON_MONOTONIC_FX_JOURNAL_SEQUENCE" });
  assert.throws(() => replayFxPaperJournal({ events: [events[0], { ...events[1], timestamp: events[0].timestamp }] }), { code: "NON_CHRONOLOGICAL_FX_JOURNAL" });
});

test("rejects invalid lifecycle transitions and duplicate opens", () => {
  assert.throws(() => replayFxPaperJournal({ events: [events[1]] }), { code: "FX_JOURNAL_TRADE_NOT_OPEN" });
  assert.throws(() => replayFxPaperJournal({ events: [events[0], { ...events[1], eventId: "evt-x", type: "trade-opened" }] }), { code: "DUPLICATE_FX_JOURNAL_OPEN" });
  assert.throws(() => replayFxPaperJournal({ events: [...events, { ...events[2], eventId: "evt-4", sequence: 4, timestamp: "2026-01-01T00:03:00Z" }] }), { code: "FX_JOURNAL_TRADE_ALREADY_CLOSED" });
});

test("rejects malformed price levels, payload overrides, sparse arrays and unknown fields", () => {
  const badOpen = { ...events[0], payload: { ...events[0].payload, stopPrice: "1.1200" } };
  assert.throws(() => replayFxPaperJournal({ events: [badOpen] }), { code: "INVALID_FX_JOURNAL_PRICE_LEVELS" });
  const badUpdate = { ...events[1], payload: { stopPrice: "1.0900", quantity: 9 } };
  assert.throws(() => replayFxPaperJournal({ events: [events[0], badUpdate] }), { code: "INVALID_FX_JOURNAL_UPDATE" });
  const sparse = [events[0], events[1]]; delete sparse[1];
  assert.throws(() => replayFxPaperJournal({ events: sparse }), { code: "INVALID_FX_JOURNAL_EVENTS" });
  assert.throws(() => replayFxPaperJournal({ events, unknown: true }), { code: "UNEXPECTED_FX_JOURNAL_FIELD" });
});
