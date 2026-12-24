import test from "node:test";
import assert from "node:assert/strict";
import { runFxRiskReservationUnitOfWork } from "../lib/math-foundation/fx-risk-reservation-runtime.mjs";

const input = {
  tenantId: "tenant-01",
  accountId: "account-01",
  operation: "reserve",
  idempotencyKey: "request-0001",
  requestDigest: "a".repeat(64)
};

test("executes the command only inside the adapter-owned scoped transaction", async () => {
  const events = [];
  const result = await runFxRiskReservationUnitOfWork({
    ...input,
    transactionRunner: async (scope, work) => {
      events.push("begin");
      assert.deepEqual(scope, { ...input });
      assert.ok(Object.isFrozen(scope));
      const value = await work({ transactionId: "tx-01" });
      events.push("commit");
      return value;
    },
    execute: async (tx, scope) => {
      events.push("execute");
      assert.equal(tx.transactionId, "tx-01");
      assert.equal(scope.accountId, "account-01");
      return { reservationId: "res-01", status: "ACTIVE" };
    }
  });
  assert.deepEqual(events, ["begin", "execute", "commit"]);
  assert.deepEqual(result, { reservationId: "res-01", status: "ACTIVE" });
});

test("propagates command failure so the adapter can roll back the whole unit of work", async () => {
  const events = [];
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input,
    transactionRunner: async (_scope, work) => {
      events.push("begin");
      try {
        await work({ transactionId: "tx-02" });
        events.push("commit");
      } catch (error) {
        events.push("rollback");
        throw error;
      }
    },
    execute: async () => { throw new Error("position insert failed"); }
  }), /position insert failed/);
  assert.deepEqual(events, ["begin", "rollback"]);
});

test("supports adapter-controlled serialization retries without changing command identity", async () => {
  const identities = [];
  let attempts = 0;
  const result = await runFxRiskReservationUnitOfWork({
    ...input,
    transactionRunner: async (_scope, work) => {
      let value;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        attempts += 1;
        value = await work({ attempt });
      }
      return value;
    },
    execute: async (_tx, scope) => {
      identities.push([scope.idempotencyKey, scope.requestDigest]);
      return { accepted: true };
    }
  });
  assert.equal(attempts, 2);
  assert.deepEqual(identities, [
    ["request-0001", "a".repeat(64)],
    ["request-0001", "a".repeat(64)]
  ]);
  assert.deepEqual(result, { accepted: true });
});

test("rejects invalid scope, operation, idempotency and digest before opening a transaction", async () => {
  let opened = false;
  const transactionRunner = async () => { opened = true; };
  const execute = async () => null;
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input, tenantId: "", transactionRunner, execute
  }), { code: "INVALID_FX_RESERVATION_RUNTIME_SCOPE" });
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input, tenantId: "   ", transactionRunner, execute
  }), { code: "INVALID_FX_RESERVATION_RUNTIME_SCOPE" });
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input, accountId: "account\n01", transactionRunner, execute
  }), { code: "INVALID_FX_RESERVATION_RUNTIME_SCOPE" });
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input, operation: "trade-live", transactionRunner, execute
  }), { code: "INVALID_FX_RESERVATION_RUNTIME_OPERATION" });
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input, idempotencyKey: "short", transactionRunner, execute
  }), { code: "INVALID_FX_RESERVATION_RUNTIME_IDEMPOTENCY_KEY" });
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input, requestDigest: "bad", transactionRunner, execute
  }), { code: "INVALID_FX_RESERVATION_RUNTIME_REQUEST_DIGEST" });
  assert.equal(opened, false);
});

test("rejects missing transaction handles and accessor inputs without invoking getters", async () => {
  await assert.rejects(runFxRiskReservationUnitOfWork({
    ...input, transactionRunner: async (_scope, work) => work(null), execute: async () => null
  }), { code: "INVALID_FX_RESERVATION_TRANSACTION_HANDLE" });
  let invoked = false;
  const accessor = { ...input, transactionRunner: async () => null, execute: async () => null };
  Object.defineProperty(accessor, "accountId", {
    enumerable: true, get() { invoked = true; return "account-01"; }
  });
  await assert.rejects(runFxRiskReservationUnitOfWork(accessor), {
    code: "INVALID_FX_RESERVATION_RUNTIME_INPUT"
  });
  assert.equal(invoked, false);
});
