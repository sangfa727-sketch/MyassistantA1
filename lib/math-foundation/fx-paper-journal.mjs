import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const finite = (value, field) => {
  try {
    if (typeof value === "number" && !Number.isSafeInteger(value)) fail("UNSAFE_FX_JOURNAL_NUMBER", field + " must be supplied as a decimal string unless it is a safe integer.");
    return Decimal.from(value);
  } catch (error) {
    if (error instanceof MathFoundationError) throw error;
    fail("INVALID_FX_JOURNAL_VALUE", field + " must be a valid finite decimal.");
  }
};
const positive = (value, field) => {
  const result = finite(value, field);
  if (result.compare("0") <= 0) fail("INVALID_FX_JOURNAL_VALUE", field + " must be greater than zero.");
  return result;
};
const timestampValue = value => typeof value === "number" && Number.isFinite(value) ? value :
  typeof value === "string" && value.trim() !== "" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;

const EVENT_FIELDS = new Set(["eventId", "tradeId", "sequence", "timestamp", "type", "payload"]);

/**
 * Rebuild a deterministic paper-trade journal from append-only lifecycle events.
 * This is an in-memory pure replay function; it does not persist data or place orders.
 */
export function replayFxPaperJournal(input = {}) {
  if (!plain(input)) fail("INVALID_FX_JOURNAL_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) if (!["events", "precision"].includes(key)) fail("UNEXPECTED_FX_JOURNAL_FIELD", "Unexpected field: " + key + ".");
  const { events, precision = 4 } = input;
  if (!Array.isArray(events) || events.length < 1 || events.length > 10000) fail("INVALID_FX_JOURNAL_EVENTS", "Provide 1 to 10000 journal events.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) fail("INVALID_PRECISION", "precision must be an integer from 0 to 8.");

  const eventIds = new Set();
  const trades = new Map();
  const normalizedEvents = [];
  let previousSequence = 0;
  let previousTimestamp = -Infinity;

  for (let index = 0; index < events.length; index += 1) {
    if (!Object.hasOwn(events, index)) fail("INVALID_FX_JOURNAL_EVENTS", "Events cannot be sparse.");
    const event = events[index];
    if (!plain(event)) fail("INVALID_FX_JOURNAL_EVENT", "Each event must be a plain object.");
    for (const key of Object.keys(event)) if (!EVENT_FIELDS.has(key)) fail("UNEXPECTED_FX_JOURNAL_EVENT_FIELD", "Unexpected event field: " + key + ".");
    const { eventId, tradeId, sequence, timestamp, type, payload } = event;
    if (typeof eventId !== "string" || !eventId.trim() || eventId.length > 128) fail("INVALID_FX_JOURNAL_EVENT_ID", "eventId must be a non-empty string up to 128 characters.");
    if (eventIds.has(eventId)) fail("DUPLICATE_FX_JOURNAL_EVENT", "Duplicate eventId: " + eventId + ".");
    eventIds.add(eventId);
    if (typeof tradeId !== "string" || !tradeId.trim() || tradeId.length > 128) fail("INVALID_FX_JOURNAL_TRADE_ID", "tradeId must be a non-empty string up to 128 characters.");
    if (!Number.isSafeInteger(sequence) || sequence <= previousSequence) fail("NON_MONOTONIC_FX_JOURNAL_SEQUENCE", "Event sequence numbers must be safe integers in strictly increasing order.");
    previousSequence = sequence;
    const currentTimestamp = timestampValue(timestamp);
    if (!Number.isFinite(currentTimestamp) || currentTimestamp <= previousTimestamp) fail("NON_CHRONOLOGICAL_FX_JOURNAL", "Event timestamps must be valid and strictly increasing.");
    previousTimestamp = currentTimestamp;
    if (!["trade-opened", "trade-updated", "trade-closed"].includes(type)) fail("INVALID_FX_JOURNAL_EVENT_TYPE", "Unsupported lifecycle event type.");
    if (!plain(payload)) fail("INVALID_FX_JOURNAL_PAYLOAD", "Event payload must be a plain object.");

    let trade = trades.get(tradeId);
    if (type === "trade-opened") {
      if (trade) fail("DUPLICATE_FX_JOURNAL_OPEN", "A tradeId can be opened only once.");
      const allowed = new Set(["direction", "quantity", "entryPrice", "stopPrice", "targetPrice", "initialRiskCash", "symbol"]);
      for (const key of Object.keys(payload)) if (!allowed.has(key)) fail("UNEXPECTED_FX_JOURNAL_PAYLOAD_FIELD", "Unexpected open payload field: " + key + ".");
      if (payload.direction !== "long" && payload.direction !== "short") fail("INVALID_FX_JOURNAL_DIRECTION", "direction must be long or short.");
      if (payload.symbol !== undefined && (typeof payload.symbol !== "string" || !payload.symbol.trim() || payload.symbol.length > 32)) fail("INVALID_FX_JOURNAL_SYMBOL", "symbol must be a non-empty string up to 32 characters.");
      const quantity = positive(payload.quantity, "quantity");
      const entryPrice = positive(payload.entryPrice, "entryPrice");
      const stopPrice = positive(payload.stopPrice, "stopPrice");
      const targetPrice = positive(payload.targetPrice, "targetPrice");
      const initialRiskCash = positive(payload.initialRiskCash, "initialRiskCash");
      if (payload.direction === "long" ? !(stopPrice.compare(entryPrice) < 0 && targetPrice.compare(entryPrice) > 0) : !(stopPrice.compare(entryPrice) > 0 && targetPrice.compare(entryPrice) < 0)) {
        fail("INVALID_FX_JOURNAL_PRICE_LEVELS", "Stop and target must be on the correct sides of entryPrice for the trade direction.");
      }
      trade = {
        tradeId, status: "open", direction: payload.direction, symbol: payload.symbol ?? null,
        quantity: quantity.toString(), entryPrice: entryPrice.toString(), stopPrice: stopPrice.toString(), targetPrice: targetPrice.toString(), initialRiskCash: initialRiskCash.toString(),
        openedAt: timestamp, closedAt: null, exitPrice: null, netPnl: null, exitReason: null,
        eventCount: 1, lastSequence: sequence
      };
      trades.set(tradeId, trade);
    } else {
      if (!trade) fail("FX_JOURNAL_TRADE_NOT_OPEN", "Lifecycle event references a trade that has not been opened.");
      if (trade.status !== "open") fail("FX_JOURNAL_TRADE_ALREADY_CLOSED", "A closed trade cannot receive further lifecycle events.");
      if (type === "trade-updated") {
        const keys = Object.keys(payload);
        if (!keys.length || keys.some(key => !["stopPrice", "targetPrice"].includes(key))) fail("INVALID_FX_JOURNAL_UPDATE", "Updates must contain stopPrice and/or targetPrice only.");
        const stopPrice = payload.stopPrice === undefined ? Decimal.from(trade.stopPrice) : positive(payload.stopPrice, "stopPrice");
        const targetPrice = payload.targetPrice === undefined ? Decimal.from(trade.targetPrice) : positive(payload.targetPrice, "targetPrice");
        if (trade.direction === "long" ? !(stopPrice.compare(trade.entryPrice) < 0 && targetPrice.compare(trade.entryPrice) > 0) : !(stopPrice.compare(trade.entryPrice) > 0 && targetPrice.compare(trade.entryPrice) < 0)) {
          fail("INVALID_FX_JOURNAL_PRICE_LEVELS", "Updated stop and target must remain on the correct sides of entryPrice.");
        }
        trade.stopPrice = stopPrice.toString();
        trade.targetPrice = targetPrice.toString();
        trade.eventCount += 1;
        trade.lastSequence = sequence;
      } else {
        for (const key of Object.keys(payload)) if (!["exitPrice", "netPnl", "exitReason"].includes(key)) fail("UNEXPECTED_FX_JOURNAL_PAYLOAD_FIELD", "Unexpected close payload field: " + key + ".");
        if (typeof payload.exitReason !== "string" || !payload.exitReason.trim() || payload.exitReason.length > 64) fail("INVALID_FX_JOURNAL_EXIT_REASON", "exitReason must be a non-empty string up to 64 characters.");
        trade.exitPrice = positive(payload.exitPrice, "exitPrice").toString();
        trade.netPnl = finite(payload.netPnl, "netPnl").toString();
        trade.exitReason = payload.exitReason;
        trade.closedAt = timestamp;
        trade.status = "closed";
        trade.eventCount += 1;
        trade.lastSequence = sequence;
      }
    }
    normalizedEvents.push(freeze({
      eventId, tradeId, sequence, timestamp, type,
      payload: freeze({ ...payload })
    }));
  }

  const snapshots = [...trades.values()].map(trade => freeze({ ...trade }));
  const openTrades = snapshots.filter(trade => trade.status === "open");
  const closedTrades = snapshots.filter(trade => trade.status === "closed");
  const netRealizedPnl = closedTrades.reduce((sum, trade) => sum.add(trade.netPnl), new Decimal(0n));
  return freeze({
    ok: true,
    engine: "decimal-bigint-v1",
    version: "1.39.0",
    method: "append-only-deterministic-paper-trade-lifecycle-replay",
    eventCount: normalizedEvents.length,
    tradeCount: snapshots.length,
    openTradeCount: openTrades.length,
    closedTradeCount: closedTrades.length,
    netRealizedPnl: netRealizedPnl.toString(),
    events: freeze(normalizedEvents),
    trades: freeze(snapshots),
    openTrades: freeze(openTrades),
    closedTrades: freeze(closedTrades),
    methodology: freeze({
      ordering: "Globally strictly increasing integer sequence and strictly increasing timestamps are required.",
      idempotency: "Duplicate event IDs are rejected; replay does not silently skip or double-apply events.",
      lifecycle: "Each tradeId has exactly one open event, zero or more updates while open, and at most one close event.",
      corrections: "Events are immutable; corrections must be represented by a separate compensating-event design rather than editing prior events.",
      persistence: "This function is a pure in-memory replay core. Durable storage, transactional append, sequence allocation, and cross-process deduplication are not provided."
    }),
    limitations: "Paper journal state reconstruction only. It does not calculate broker fills, unrealized PnL, margin, financing, or live execution; it does not persist events or guarantee cross-process idempotency. Validate event authenticity and authorization at the storage/API boundary.",
    trace: freeze(["validate-event-envelope-and-chronology", "enforce-global-idempotency-and-sequence", "apply-open-update-close-state-transitions", "derive-open-and-closed-trade-views", "aggregate-realized-pnl", "freeze-replay-result"])
  });
}
