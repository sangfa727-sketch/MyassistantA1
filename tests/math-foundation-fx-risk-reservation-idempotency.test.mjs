import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeFxReservationRequest,
  evaluateFxReservationIdempotency
} from "../lib/math-foundation/fx-risk-reservation-idempotency.mjs";
import { MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const identity = {
  tenantId: "tenant-01", accountId: "account-01", operation: "reserve",
  idempotencyKey: "request-0001", requestDigest: "a".repeat(64)
};
const stored = {
  ...identity, recordId: "reservation-01",
  result: { reservationId: "reservation-01", status: "ACTIVE", riskAmount: "12.50" }
};

test("canonicalizes object key order, Unicode NFC, and decimal strings deterministically", () => {
  const a = canonicalizeFxReservationRequest({ z: "cafe\u0301", amount: "12.50", a: [2, 1] });
  const b = canonicalizeFxReservationRequest({ a: [2, 1], amount: "12.50", z: "café" });
  assert.equal(a.canonicalJson, b.canonicalJson);
  assert.equal(a.canonicalJson, '{"a":[2,1],"amount":"12.50","z":"café"}');
  assert.equal(a.version, "1.43.0");
  assert.equal(MATH_FOUNDATION_VERSION, "1.43.0");
});

test("returns new when no scoped idempotency record exists", () => {
  const result = evaluateFxReservationIdempotency({ ...identity, existingRecord: null });
  assert.equal(result.decision, "new");
  assert.equal(result.replay, false);
});

test("replays the original immutable result for the same scoped key and digest", () => {
  const result = evaluateFxReservationIdempotency({ ...identity, existingRecord: stored });
  assert.equal(result.decision, "replay");
  assert.equal(result.replay, true);
  assert.equal(result.recordId, "reservation-01");
  assert.deepEqual(result.originalResult, stored.result);
  assert.ok(Object.isFrozen(result.originalResult));
});

test("replay preserves the exact stored result while returning an immutable copy", () => {
  const original = { label: "cafe\u0301", nested: { amount: "12.50" } };
  const record = { ...stored, result: original };
  const result = evaluateFxReservationIdempotency({ ...identity, existingRecord: record });
  assert.equal(result.originalResult.label, "cafe\u0301");
  assert.notEqual(result.originalResult, original);
  assert.ok(Object.isFrozen(result.originalResult.nested));
});

test("returns conflict when a scoped key is reused with different request content", () => {
  const result = evaluateFxReservationIdempotency({
    ...identity, requestDigest: "b".repeat(64), existingRecord: stored
  });
  assert.equal(result.decision, "conflict");
  assert.equal(result.replay, false);
  assert.equal(result.recordId, "reservation-01");
});

test("rejects cross-scope records and malformed keys or digests", () => {
  assert.throws(() => evaluateFxReservationIdempotency({
    ...identity, existingRecord: { ...stored, accountId: "account-02" }
  }), { code: "FX_RESERVATION_IDEMPOTENCY_SCOPE_MISMATCH" });
  assert.throws(() => evaluateFxReservationIdempotency({
    ...identity, idempotencyKey: "short", existingRecord: null
  }), { code: "INVALID_FX_RESERVATION_IDEMPOTENCY_KEY" });
  assert.throws(() => evaluateFxReservationIdempotency({
    ...identity, requestDigest: "not-a-digest", existingRecord: null
  }), { code: "INVALID_FX_RESERVATION_REQUEST_DIGEST" });
});

test("rejects non-canonical numbers, undefined, cycles, sparse arrays, and Unicode key collisions", () => {
  assert.throws(() => canonicalizeFxReservationRequest({ amount: 1.25 }), { code: "FX_RESERVATION_NON_CANONICAL_NUMBER" });
  assert.throws(() => canonicalizeFxReservationRequest({ value: undefined }), { code: "FX_RESERVATION_NON_JSON_VALUE" });
  const cycle = {}; cycle.self = cycle;
  assert.throws(() => canonicalizeFxReservationRequest(cycle), { code: "FX_RESERVATION_CIRCULAR_REQUEST" });
  const sparse = []; sparse[1] = "x";
  assert.throws(() => canonicalizeFxReservationRequest(sparse), { code: "FX_RESERVATION_SPARSE_ARRAY" });
  assert.throws(() => canonicalizeFxReservationRequest({ "é": 1, "e\u0301": 2 }), { code: "FX_RESERVATION_NORMALIZED_KEY_COLLISION" });
});

test("rejects getters and symbol properties without invoking getters", () => {
  let invoked = false;
  const accessor = {};
  Object.defineProperty(accessor, "value", { enumerable: true, get() { invoked = true; return 1; } });
  assert.throws(() => canonicalizeFxReservationRequest(accessor), { code: "FX_RESERVATION_NON_JSON_VALUE" });
  assert.equal(invoked, false);
  const symbolValue = { value: 1, [Symbol("hidden")]: 2 };
  assert.throws(() => canonicalizeFxReservationRequest(symbolValue), { code: "FX_RESERVATION_NON_JSON_VALUE" });
  const array = [1];
  Object.defineProperty(array, "0", { enumerable: true, get() { invoked = true; return 1; } });
  assert.throws(() => canonicalizeFxReservationRequest(array), { code: "FX_RESERVATION_NON_JSON_VALUE" });
  assert.equal(invoked, false);
});

test("rejects non-plain objects and excessive canonical payloads", () => {
  assert.throws(() => canonicalizeFxReservationRequest(new Date()), { code: "FX_RESERVATION_NON_JSON_VALUE" });
  assert.throws(() => canonicalizeFxReservationRequest("x".repeat(9000)), { code: "FX_RESERVATION_CANONICAL_LIMIT" });
  assert.throws(() => canonicalizeFxReservationRequest(Array.from({ length: 1001 }, () => 1)), { code: "FX_RESERVATION_CANONICAL_LIMIT" });
});
