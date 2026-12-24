import test from "node:test";
import assert from "node:assert/strict";
import { runFxRiskReservationAdmissionCommand } from "../lib/math-foundation/fx-risk-reservation-orchestration.mjs";

const digest = "b".repeat(64);
const admissionInput = {
  capacityInput: {
    tenantId: "tenant-01", expectedTenantId: "tenant-01",
    accountId: "account-01", expectedAccountId: "account-01",
    accountCurrency: "USD", openPositions: [], reservations: []
  },
  admissionInput: {
    accountId: "account-01", expectedAccountId: "account-01",
    accountCurrency: "USD", riskAmountsCurrency: "USD",
    snapshotCapturedAtMs: 1000, nowMs: 1000, maxSnapshotAgeMs: 5000,
    riskGate: { status: "clear", allowNewTrades: true },
    proposedRiskAmount: "10", maxAggregateRiskAmount: "100", maxOpenPositions: 3
  }
};
function makeInput(overrides = {}) {
  const events = [];
  return {
    events,
    input: {
      tenantId: "tenant-01", accountId: "account-01",
      idempotencyKey: "request-0001", requestDigest: digest,
      transactionRunner: async (scope, work) => {
        events.push("begin");
        const result = await work({ tx: true });
        events.push("commit");
        return result;
      },
      findIdempotencyRecord: async () => { events.push("lookup"); return null; },
      expireActiveReservations: async () => { events.push("expire"); },
      loadAdmissionInput: async () => { events.push("snapshot"); return admissionInput; },
      createReservation: async () => { events.push("insert"); return { reservationId: "res-01", status: "ACTIVE" }; },
      persistIdempotencyRecord: async (_tx, scope, result) => {
        events.push("idempotency-write");
        assert.equal(scope.operation, "reserve");
        assert.equal(result.decision, "reserved");
      },
      ...overrides
    }
  };
}

test("runs lookup, expiry, trusted admission and reservation/idempotency writes in one transaction", async () => {
  const { input, events } = makeInput();
  const result = await runFxRiskReservationAdmissionCommand(input);
  assert.equal(result.decision, "reserved");
  assert.deepEqual(events, ["begin", "lookup", "expire", "snapshot", "insert", "idempotency-write", "commit"]);
});

test("replays an existing matching idempotency record without expiry or reservation writes", async () => {
  const original = { reservationId: "res-existing", status: "ACTIVE" };
  const { input, events } = makeInput({
    findIdempotencyRecord: async () => ({
      tenantId: "tenant-01", accountId: "account-01", operation: "reserve",
      idempotencyKey: "request-0001", requestDigest: digest,
      recordId: "idem-01", result: original
    })
  });
  const result = await runFxRiskReservationAdmissionCommand(input);
  assert.equal(result.decision, "replay");
  assert.deepEqual(result.result, original);
  assert.deepEqual(events, ["begin", "commit"]);
});

test("returns idempotency conflict without mutating or expiring anything", async () => {
  const { input, events } = makeInput({
    findIdempotencyRecord: async () => ({
      tenantId: "tenant-01", accountId: "account-01", operation: "reserve",
      idempotencyKey: "request-0001", requestDigest: "c".repeat(64),
      recordId: "idem-02", result: { ignored: true }
    })
  });
  const result = await runFxRiskReservationAdmissionCommand(input);
  assert.equal(result.decision, "conflict");
  assert.deepEqual(events, ["begin", "commit"]);
});

test("denies admission and persists the original denial without creating a reservation", async () => {
  const { input, events } = makeInput({
    loadAdmissionInput: async () => {
      events.push("snapshot");
      return {
        ...admissionInput,
        admissionInput: { ...admissionInput.admissionInput, riskGate: { status: "blocked", allowNewTrades: false } }
      };
    },
    persistIdempotencyRecord: async (_tx, _scope, result) => {
      events.push("idempotency-write");
      assert.equal(result.decision, "deny");
    }
  });
  const result = await runFxRiskReservationAdmissionCommand(input);
  assert.equal(result.decision, "deny");
  assert.deepEqual(events, ["begin", "lookup", "expire", "snapshot", "idempotency-write", "commit"]);
});

test("propagates write failure so the adapter can roll back all orchestration work", async () => {
  const events = [];
  const { input } = makeInput({
    transactionRunner: async (_scope, work) => {
      events.push("begin");
      try { return await work({ tx: true }); }
      catch (error) { events.push("rollback"); throw error; }
    },
    persistIdempotencyRecord: async () => { throw new Error("idempotency insert failed"); }
  });
  await assert.rejects(runFxRiskReservationAdmissionCommand(input), /idempotency insert failed/);
  assert.deepEqual(events, ["begin", "rollback"]);
});

test("rejects accessor properties before invoking getters", async () => {
  const { input } = makeInput();
  let invoked = false;
  Object.defineProperty(input, "accountId", {
    enumerable: true, get() { invoked = true; return "account-01"; }
  });
  await assert.rejects(runFxRiskReservationAdmissionCommand(input), {
    code: "INVALID_FX_RESERVATION_ORCHESTRATION_INPUT"
  });
  assert.equal(invoked, false);
});
