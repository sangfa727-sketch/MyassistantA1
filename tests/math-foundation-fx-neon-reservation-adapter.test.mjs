import test from "node:test";
import assert from "node:assert/strict";
import { createNeonFxReservationDomainAdapter } from "../lib/math-foundation/adapters/neon/fx-reservation-adapter.mjs";

const pool = { connect: async () => { throw new Error("Unexpected database connection."); } };

test("requires a trusted admission policy loader", () => {
  assert.throws(() => createNeonFxReservationDomainAdapter({ pool }), /loadAdmissionPolicy/);
});

test("rejects an unsafe reservation TTL", () => {
  assert.throws(() => createNeonFxReservationDomainAdapter({
    pool, loadAdmissionPolicy: async () => ({}), reservationTtlMs: 0
  }), /reservationTtlMs/);
});

test("exposes the four reservation lifecycle commands without opening a connection", async () => {
  const adapter = createNeonFxReservationDomainAdapter({
    pool, loadAdmissionPolicy: async () => ({})
  });
  assert.deepEqual(Object.keys(adapter).sort(), ["close", "consume", "expire", "release", "reserve"]);
  await adapter.close();
});

test("does not start a transaction when a command is missing its trusted input", async () => {
  const adapter = createNeonFxReservationDomainAdapter({
    pool, loadAdmissionPolicy: async () => ({})
  });
  await assert.rejects(adapter.reserve({}), { code: "MISSING_FX_RESERVATION_ORCHESTRATION_FIELD" });
  await assert.rejects(adapter.consume({}), { code: "MISSING_FX_RESERVATION_CONSUME_FIELD" });
  await assert.rejects(adapter.release({}), { code: "MISSING_FX_RESERVATION_RELEASE_FIELD" });
  await assert.rejects(adapter.expire({}), { code: "MISSING_FX_RESERVATION_EXPIRY_WORKER_FIELD" });
});
