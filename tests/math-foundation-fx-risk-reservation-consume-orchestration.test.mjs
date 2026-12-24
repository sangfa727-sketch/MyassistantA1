import test from "node:test";
import assert from "node:assert/strict";
import { runFxRiskReservationConsumeCommand } from "../lib/math-foundation/fx-risk-reservation-consume-orchestration.mjs";

const digest = "d".repeat(64);
const approvedPosition = Object.freeze({
  symbol: "EURUSD", direction: "long", quantity: "1000",
  entryPrice: "1.10000", stopPrice: "1.09500", targetPrice: "1.11000",
  riskAmount: "5.00", currency: "USD"
});
const activeReservation = () => ({
  reservationId: "res-01", accountId: "acct-01", status: "ACTIVE",
  version: 3, createdAtMs: 1000, expiresAtMs: 5000
});
const consumedReservation = () => ({
  ...activeReservation(), status: "CONSUMED", version: 4, positionId: "paper-01"
});
function setup(overrides = {}) {
  const events = [];
  const state = { reservation: activeReservation(), position: null };
  const input = {
    tenantId: "tenant-01", accountId: "acct-01",
    idempotencyKey: "consume-0001", requestDigest: digest,
    reservationId: "res-01", expectedVersion: 3,
    positionId: "paper-01", positionPayload: { ...approvedPosition },
    transactionRunner: async (_scope, work) => {
      events.push("begin");
      const before = { ...state };
      try {
        const result = await work({ tx: true });
        events.push("commit");
        return result;
      } catch (error) {
        state.reservation = before.reservation;
        state.position = before.position;
        events.push("rollback");
        throw error;
      }
    },
    findIdempotencyRecord: async () => { events.push("lookup-idempotency"); return null; },
    loadReservation: async () => {
      events.push("load-reservation");
      return { reservation: state.reservation, approvedPosition, nowMs: 4000 };
    },
    findPaperPositionByReservation: async () => { events.push("find-position"); return state.position; },
    createPaperPosition: async (_tx, _scope, value) => {
      events.push("create-position");
      state.position = { ...value, accountId: "acct-01" };
      return state.position;
    },
    updateReservation: async (_tx, _scope, next, expectedVersion) => {
      events.push("update-reservation");
      assert.equal(expectedVersion, 3);
      state.reservation = next;
    },
    persistIdempotencyRecord: async (_tx, scope, result) => {
      events.push("persist-idempotency");
      assert.equal(scope.operation, "consume");
      assert.ok(["consumed", "expired"].includes(result.decision));
    },
    ...overrides
  };
  return { input, events, state };
}

test("creates one paper position and consumes the reservation in one transaction", async () => {
  const { input, events, state } = setup();
  const result = await runFxRiskReservationConsumeCommand(input);
  assert.equal(result.decision, "consumed");
  assert.equal(result.position.positionId, "paper-01");
  assert.equal(state.reservation.status, "CONSUMED");
  assert.deepEqual(events, [
    "begin", "lookup-idempotency", "load-reservation",
    "create-position", "update-reservation", "persist-idempotency", "commit"
  ]);
});

test("replays an identical idempotency record before loading or writing state", async () => {
  const original = { decision: "consumed", positionId: "paper-01" };
  const { input, events } = setup({
    findIdempotencyRecord: async () => ({
      tenantId: "tenant-01", accountId: "acct-01", operation: "consume",
      idempotencyKey: "consume-0001", requestDigest: digest,
      recordId: "idem-01", result: original
    })
  });
  const result = await runFxRiskReservationConsumeCommand(input);
  assert.equal(result.decision, "replay");
  assert.deepEqual(result.result, original);
  assert.deepEqual(events, ["begin", "commit"]);
});

test("returns a digest conflict without loading the reservation", async () => {
  const { input, events } = setup({
    findIdempotencyRecord: async () => ({
      tenantId: "tenant-01", accountId: "acct-01", operation: "consume",
      idempotencyKey: "consume-0001", requestDigest: "e".repeat(64),
      recordId: "idem-02", result: { decision: "consumed" }
    })
  });
  const result = await runFxRiskReservationConsumeCommand(input);
  assert.equal(result.decision, "conflict");
  assert.deepEqual(events, ["begin", "commit"]);
});

test("expiry takes precedence and never creates a paper position", async () => {
  const { input, events, state } = setup({
    loadReservation: async () => {
      events.push("load-reservation");
      return { reservation: state.reservation, approvedPosition, nowMs: 5000 };
    }
  });
  const result = await runFxRiskReservationConsumeCommand(input);
  assert.equal(result.decision, "expired");
  assert.equal(result.position, null);
  assert.equal(state.reservation.status, "EXPIRED");
  assert.deepEqual(events, [
    "begin", "lookup-idempotency", "load-reservation",
    "update-reservation", "persist-idempotency", "commit"
  ]);
});

test("rejects payload changes that would exceed or alter the approved reservation terms", async () => {
  const { input, events } = setup();
  input.positionPayload.quantity = "1001";
  await assert.rejects(runFxRiskReservationConsumeCommand(input), {
    code: "FX_RESERVATION_CONSUME_PAYLOAD_MISMATCH"
  });
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-reservation", "rollback"]);
});

test("rejects stale reservation versions before creating a paper position", async () => {
  const { input, events } = setup();
  input.expectedVersion = 2;
  await assert.rejects(runFxRiskReservationConsumeCommand(input), {
    code: "FX_RESERVATION_VERSION_CONFLICT"
  });
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-reservation", "rollback"]);
});

test("same terminal consume is a no-op only when the matching position already exists", async () => {
  const { input, events, state } = setup({
    loadReservation: async () => {
      events.push("load-reservation");
      return { reservation: consumedReservation(), approvedPosition, nowMs: 4000 };
    }
  });
  state.reservation = consumedReservation();
  state.position = {
    positionId: "paper-01", reservationId: "res-01", accountId: "acct-01",
    positionPayload: { ...approvedPosition }
  };
  const result = await runFxRiskReservationConsumeCommand(input);
  assert.equal(result.idempotent, true);
  assert.deepEqual(events, [
    "begin", "lookup-idempotency", "load-reservation",
    "find-position", "persist-idempotency", "commit"
  ]);
});

test("fails closed when a consumed reservation has no corresponding paper position", async () => {
  const { input, events, state } = setup({
    loadReservation: async () => {
      events.push("load-reservation");
      return { reservation: consumedReservation(), approvedPosition, nowMs: 4000 };
    }
  });
  state.reservation = consumedReservation();
  await assert.rejects(runFxRiskReservationConsumeCommand(input), {
    code: "FX_RESERVATION_CONSUME_INVARIANT_VIOLATION"
  });
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-reservation", "find-position", "rollback"]);
});

test("rolls back paper-position creation when reservation update fails", async () => {
  const { input, events, state } = setup({
    updateReservation: async () => {
      events.push("update-reservation");
      throw new Error("reservation update failed");
    }
  });
  await assert.rejects(runFxRiskReservationConsumeCommand(input), /reservation update failed/);
  assert.equal(state.position, null);
  assert.equal(state.reservation.status, "ACTIVE");
  assert.deepEqual(events, [
    "begin", "lookup-idempotency", "load-reservation",
    "create-position", "update-reservation", "rollback"
  ]);
});

test("propagates position and idempotency write failures for adapter rollback", async () => {
  for (const [field, expected] of [
    ["createPaperPosition", ["begin", "lookup-idempotency", "load-reservation", "createPaperPosition", "rollback"]],
    ["persistIdempotencyRecord", ["begin", "lookup-idempotency", "load-reservation",
      "create-position", "update-reservation", "persistIdempotencyRecord", "rollback"]]
  ]) {
    const { input, events } = setup({ [field]: async () => { events.push(field); throw new Error(field + " failed"); } });
    await assert.rejects(runFxRiskReservationConsumeCommand(input), new RegExp(field + " failed"));
    assert.deepEqual(events, expected);
  }
});

test("rejects mismatched loaded reservation identity and untrusted time", async () => {
  const { input } = setup({
    loadReservation: async () => ({
      reservation: { ...activeReservation(), reservationId: "other" },
      approvedPosition, nowMs: 4000
    })
  });
  await assert.rejects(runFxRiskReservationConsumeCommand(input), {
    code: "FX_RESERVATION_CONSUME_ID_MISMATCH"
  });
  const second = setup({
    loadReservation: async () => ({ reservation: activeReservation(), approvedPosition, nowMs: Date.now() + 0.5 })
  });
  await assert.rejects(runFxRiskReservationConsumeCommand(second.input), {
    code: "INVALID_FX_RESERVATION_CONSUME_TIME"
  });
});

test("rejects cross-account reservations and malformed/accessor command input", async () => {
  const { input } = setup({
    loadReservation: async () => ({
      reservation: { ...activeReservation(), accountId: "acct-02" }, approvedPosition, nowMs: 4000
    })
  });
  await assert.rejects(runFxRiskReservationConsumeCommand(input), {
    code: "FX_RESERVATION_ACCOUNT_SCOPE_MISMATCH"
  });
  const accessorInput = setup().input;
  let invoked = false;
  Object.defineProperty(accessorInput, "accountId", {
    enumerable: true, get() { invoked = true; return "acct-01"; }
  });
  await assert.rejects(runFxRiskReservationConsumeCommand(accessorInput), {
    code: "INVALID_FX_RESERVATION_CONSUME_INPUT"
  });
  assert.equal(invoked, false);
});
