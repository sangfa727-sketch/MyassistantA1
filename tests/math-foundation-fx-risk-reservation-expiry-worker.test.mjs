import test from "node:test";
import assert from "node:assert/strict";
import { runFxRiskReservationExpiryWorker } from "../lib/math-foundation/fx-risk-reservation-expiry-worker.mjs";

const active = (id, expiresAtMs = 5000, version = 2) => ({
  reservationId: id, accountId: "acct-01", status: "ACTIVE",
  version, createdAtMs: 1000, expiresAtMs
});
const setup = (overrides = {}) => {
  const events = [];
  const state = { reservations: [active("res-01"), active("res-02", 6000)], idempotency: null };
  const input = {
    tenantId: "tenant-01", accountId: "acct-01",
    idempotencyKey: "expiry-batch-01", requestDigest: "a".repeat(64), batchSize: 10,
    transactionRunner: async (_scope, work) => {
      events.push("begin");
      try { const result = await work({ tx: true }); events.push("commit"); return result; }
      catch (error) { events.push("rollback"); throw error; }
    },
    findIdempotencyRecord: async () => { events.push("lookup-idempotency"); return state.idempotency; },
    loadExpiredReservations: async (_tx, _scope, limit) => {
      events.push("load-expired");
      assert.equal(limit, 10);
      return { nowMs: 5000, reservations: state.reservations.filter(x => x.status === "ACTIVE" && x.expiresAtMs <= 5000).slice(0, limit) };
    },
    updateReservation: async (_tx, _scope, next, expectedVersion) => {
      events.push("update:" + next.reservationId);
      const index = state.reservations.findIndex(x => x.reservationId === next.reservationId && x.version === expectedVersion && x.status === "ACTIVE");
      if (index < 0) return false;
      state.reservations[index] = next;
      return true;
    },
    persistIdempotencyRecord: async (_tx, _scope, result) => {
      events.push("persist-idempotency");
      state.idempotency = { tenantId: "tenant-01", accountId: "acct-01", operation: "expire",
        idempotencyKey: "expiry-batch-01", requestDigest: "a".repeat(64), recordId: "idem-01", result };
    },
    ...overrides
  };
  return { input, events, state };
};

test("expires only due ACTIVE rows in a bounded transaction and records the batch outcome", async () => {
  const { input, events, state } = setup();
  const result = await runFxRiskReservationExpiryWorker(input);
  assert.equal(result.decision, "processed");
  assert.equal(result.scannedCount, 1);
  assert.equal(result.expiredCount, 1);
  assert.deepEqual(result.expiredReservationIds, ["res-01"]);
  assert.equal(state.reservations[0].status, "EXPIRED");
  assert.equal(state.reservations[1].status, "ACTIVE");
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-expired", "update:res-01", "persist-idempotency", "commit"]);
});

test("replays a completed batch before querying mutable reservations", async () => {
  const original = { decision: "processed", expiredCount: 3 };
  const { input, events } = setup({
    findIdempotencyRecord: async () => ({ tenantId: "tenant-01", accountId: "acct-01",
      operation: "expire", idempotencyKey: "expiry-batch-01", requestDigest: "a".repeat(64),
      recordId: "idem-01", result: original })
  });
  const result = await runFxRiskReservationExpiryWorker(input);
  assert.equal(result.decision, "replay");
  assert.deepEqual(result.result, original);
  assert.deepEqual(events, ["begin", "commit"]);
});

test("returns digest conflict without loading or updating reservations", async () => {
  const { input, events } = setup({
    findIdempotencyRecord: async () => ({ tenantId: "tenant-01", accountId: "acct-01",
      operation: "expire", idempotencyKey: "expiry-batch-01", requestDigest: "b".repeat(64),
      recordId: "idem-02", result: {} })
  });
  const result = await runFxRiskReservationExpiryWorker(input);
  assert.equal(result.decision, "conflict");
  assert.deepEqual(events, ["begin", "commit"]);
});

test("empty batches are successful no-ops and still persist idempotency", async () => {
  const { input, events } = setup({ loadExpiredReservations: async () => { events.push("load-expired"); return { nowMs: 5000, reservations: [] }; } });
  const result = await runFxRiskReservationExpiryWorker(input);
  assert.equal(result.expiredCount, 0);
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-expired", "persist-idempotency", "commit"]);
});

test("stale conditional updates abort the entire batch for adapter rollback", async () => {
  const { input, events } = setup({ updateReservation: async () => { events.push("stale-update"); return false; } });
  await assert.rejects(runFxRiskReservationExpiryWorker(input), { code: "FX_RESERVATION_EXPIRY_WORKER_STALE_SNAPSHOT" });
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-expired", "stale-update", "rollback"]);
});

test("rejects duplicate IDs, cross-account records and malformed trusted snapshots", async () => {
  const duplicate = setup({ loadExpiredReservations: async () => ({ nowMs: 5000, reservations: [active("same"), active("same")] }), updateReservation: async () => true });
  await assert.rejects(runFxRiskReservationExpiryWorker(duplicate.input), { code: "INVALID_FX_RESERVATION_EXPIRY_WORKER_RESERVATION" });
  const cross = setup({ loadExpiredReservations: async () => ({ nowMs: 5000, reservations: [{ ...active("res-x"), accountId: "acct-02" }] }) });
  await assert.rejects(runFxRiskReservationExpiryWorker(cross.input), { code: "FX_RESERVATION_ACCOUNT_SCOPE_MISMATCH" });
  const badTime = setup({ loadExpiredReservations: async () => ({ nowMs: 1.5, reservations: [] }) });
  await assert.rejects(runFxRiskReservationExpiryWorker(badTime.input), { code: "INVALID_FX_RESERVATION_EXPIRY_WORKER_SNAPSHOT" });
});

test("rejects invalid batch bounds and malformed accessor input without invoking getters", async () => {
  const tooLarge = setup();
  tooLarge.input.batchSize = 501;
  await assert.rejects(runFxRiskReservationExpiryWorker(tooLarge.input), { code: "INVALID_FX_RESERVATION_EXPIRY_WORKER_BATCH_SIZE" });
  const accessor = setup().input;
  let invoked = false;
  Object.defineProperty(accessor, "accountId", { enumerable: true, get() { invoked = true; return "acct-01"; } });
  await assert.rejects(runFxRiskReservationExpiryWorker(accessor), { code: "INVALID_FX_RESERVATION_EXPIRY_WORKER_INPUT" });
  assert.equal(invoked, false);
});

test("propagates idempotency persistence failures for transaction rollback", async () => {
  const { input, events } = setup({ persistIdempotencyRecord: async () => { events.push("persist-idempotency"); throw new Error("persist failed"); } });
  await assert.rejects(runFxRiskReservationExpiryWorker(input), /persist failed/);
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-expired", "update:res-01", "persist-idempotency", "rollback"]);
});
