import test from "node:test";
import assert from "node:assert/strict";
import { runFxRiskReservationReleaseCommand } from "../lib/math-foundation/fx-risk-reservation-release-orchestration.mjs";

const active = () => ({
  reservationId: "res-01", accountId: "acct-01", status: "ACTIVE",
  version: 4, createdAtMs: 1000, expiresAtMs: 5000
});
const setup = (overrides = {}) => {
  const events = [];
  const state = { reservation: active(), idempotency: null };
  const input = {
    tenantId: "tenant-01", accountId: "acct-01", idempotencyKey: "release-0001",
    requestDigest: "a".repeat(64), reservationId: "res-01", expectedVersion: 4,
    transactionRunner: async (_scope, work) => {
      events.push("begin");
      try { const result = await work({ tx: true }); events.push("commit"); return result; }
      catch (error) { events.push("rollback"); throw error; }
    },
    findIdempotencyRecord: async () => { events.push("lookup-idempotency"); return state.idempotency; },
    loadReservation: async () => { events.push("load-reservation"); return { reservation: state.reservation, nowMs: 4000 }; },
    updateReservation: async (_tx, _scope, next, expectedVersion) => {
      events.push("update-reservation");
      assert.equal(expectedVersion, 4);
      state.reservation = next;
    },
    persistIdempotencyRecord: async (_tx, _scope, result) => {
      events.push("persist-idempotency");
      state.idempotency = { tenantId: "tenant-01", accountId: "acct-01", operation: "release",
        idempotencyKey: "release-0001", requestDigest: "a".repeat(64), recordId: "idem-01", result };
    },
    ...overrides
  };
  return { input, events, state };
};

test("releases an active reservation and persists the outcome inside the transaction", async () => {
  const { input, events, state } = setup();
  const result = await runFxRiskReservationReleaseCommand(input);
  assert.equal(result.decision, "released");
  assert.deepEqual(state.reservation, { ...active(), status: "RELEASED", version: 5 });
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-reservation", "update-reservation", "persist-idempotency", "commit"]);
});

test("replays the original idempotent result before loading reservation state", async () => {
  const originalResult = { decision: "released", reservation: { status: "RELEASED" } };
  const { input, events } = setup({
    findIdempotencyRecord: async () => ({ tenantId: "tenant-01", accountId: "acct-01",
      operation: "release", idempotencyKey: "release-0001", requestDigest: "a".repeat(64),
      recordId: "idem-01", result: originalResult })
  });
  const result = await runFxRiskReservationReleaseCommand(input);
  assert.equal(result.decision, "replay");
  assert.deepEqual(result.result, originalResult);
  assert.deepEqual(events, ["begin", "commit"]);
});

test("returns digest conflict without loading or mutating reservation", async () => {
  const { input, events } = setup({
    findIdempotencyRecord: async () => ({ tenantId: "tenant-01", accountId: "acct-01",
      operation: "release", idempotencyKey: "release-0001", requestDigest: "b".repeat(64),
      recordId: "idem-02", result: {} })
  });
  const result = await runFxRiskReservationReleaseCommand(input);
  assert.equal(result.decision, "conflict");
  assert.deepEqual(events, ["begin", "commit"]);
});

test("expiry takes precedence over release and persists EXPIRED without a release write side effect", async () => {
  const { input, events, state } = setup({
    loadReservation: async () => { events.push("load-reservation"); return { reservation: state.reservation, nowMs: 5000 }; }
  });
  const result = await runFxRiskReservationReleaseCommand(input);
  assert.equal(result.decision, "expired");
  assert.equal(state.reservation.status, "EXPIRED");
  assert.deepEqual(events, ["begin", "lookup-idempotency", "load-reservation", "update-reservation", "persist-idempotency", "commit"]);
});

test("rejects stale versions and cross-account reservations before writes", async () => {
  const stale = setup();
  stale.input.expectedVersion = 3;
  await assert.rejects(runFxRiskReservationReleaseCommand(stale.input), { code: "FX_RESERVATION_VERSION_CONFLICT" });
  assert.deepEqual(stale.events, ["begin", "lookup-idempotency", "load-reservation", "rollback"]);
  const cross = setup({ loadReservation: async () => ({ reservation: { ...active(), accountId: "acct-02" }, nowMs: 4000 }) });
  await assert.rejects(runFxRiskReservationReleaseCommand(cross.input), { code: "FX_RESERVATION_ACCOUNT_SCOPE_MISMATCH" });
});

test("a repeated release with a different idempotency key is a terminal no-op", async () => {
  const released = { ...active(), status: "RELEASED", version: 5 };
  const { input, events, state } = setup({
    loadReservation: async () => { events.push("load-reservation"); return { reservation: released, nowMs: 4000 }; }
  });
  state.reservation = released;
  input.idempotencyKey = "release-0002";
  input.requestDigest = "c".repeat(64);
  const result = await runFxRiskReservationReleaseCommand(input);
  assert.equal(result.decision, "released");
  assert.equal(result.idempotent, true);
  assert.equal(events.includes("update-reservation"), false);
  assert.deepEqual(events.slice(-2), ["persist-idempotency", "commit"]);
});

test("propagates reservation and idempotency write failures for adapter rollback", async () => {
  for (const [field, expected] of [
    ["updateReservation", ["begin", "lookup-idempotency", "load-reservation", "update-reservation", "rollback"]],
    ["persistIdempotencyRecord", ["begin", "lookup-idempotency", "load-reservation", "update-reservation", "persist-idempotency", "rollback"]]
  ]) {
    const { input, events } = setup({ [field]: async () => { events.push(field === "persistIdempotencyRecord" ? "persist-idempotency" : "update-reservation"); throw new Error(field + " failed"); } });
    await assert.rejects(runFxRiskReservationReleaseCommand(input), new RegExp(field + " failed"));
    assert.deepEqual(events, expected);
  }
});

test("rejects malformed command records and untrusted server time", async () => {
  const accessor = setup().input;
  let invoked = false;
  Object.defineProperty(accessor, "accountId", { enumerable: true, get() { invoked = true; return "acct-01"; } });
  await assert.rejects(runFxRiskReservationReleaseCommand(accessor), { code: "INVALID_FX_RESERVATION_RELEASE_INPUT" });
  assert.equal(invoked, false);
  const badTime = setup({ loadReservation: async () => ({ reservation: active(), nowMs: 1.5 }) });
  await assert.rejects(runFxRiskReservationReleaseCommand(badTime.input), { code: "INVALID_FX_RESERVATION_RELEASE_TIME" });
});
