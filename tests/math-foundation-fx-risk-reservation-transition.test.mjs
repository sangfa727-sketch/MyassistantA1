import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFxRiskReservationTransition } from "../lib/math-foundation/fx-risk-reservation-transition.mjs";
import { MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const reservation = {
  reservationId: "res-01", accountId: "acct-01", status: "ACTIVE",
  version: 4, createdAtMs: 1000, expiresAtMs: 5000
};
const run = (overrides = {}) => {
  const input = { reservation, expectedAccountId: "acct-01", expectedVersion: 4,
    action: "consume", nowMs: 4000, positionId: "paper-01", ...overrides };
  if (input.action !== "consume") delete input.positionId;
  return evaluateFxRiskReservationTransition(input);
};

test("consumes an active reservation into one paper position and increments version", () => {
  const result = run();
  assert.equal(MATH_FOUNDATION_VERSION, "1.48.0");
  assert.equal(result.version, "1.44.0");
  assert.equal(result.changed, true);
  assert.deepEqual(result.reservation, { ...reservation, status: "CONSUMED", version: 5, positionId: "paper-01" });
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.reservation));
});

test("releases an active reservation and does not mutate the input", () => {
  const before = JSON.stringify(reservation);
  const result = run({ action: "release", positionId: undefined });
  assert.equal(result.reservation.status, "RELEASED");
  assert.equal(result.reservation.version, 5);
  assert.equal(JSON.stringify(reservation), before);
});

test("expiry takes precedence over consume or release at the expiry boundary", () => {
  for (const action of ["consume", "release", "expire"]) {
    const result = run({ action, nowMs: 5000, ...(action === "consume" ? { positionId: "paper-01" } : { positionId: undefined }) });
    assert.equal(result.reservation.status, "EXPIRED");
    assert.equal(result.changed, true);
  }
});

test("allows explicit expiry only at or after expiresAtMs", () => {
  assert.throws(() => run({ action: "expire", positionId: undefined }), { code: "FX_RESERVATION_NOT_EXPIRED" });
  assert.equal(run({ action: "expire", nowMs: 5000, positionId: undefined }).reservation.status, "EXPIRED");
});

test("repeated identical terminal outcomes are idempotent no-ops", () => {
  const consumed = { ...reservation, status: "CONSUMED", version: 5, positionId: "paper-01" };
  const result = run({ reservation: consumed, expectedVersion: 4 });
  assert.equal(result.changed, false);
  assert.equal(result.idempotent, true);
  assert.equal(result.reservation.version, 5);
  const released = { ...reservation, status: "RELEASED", version: 5 };
  assert.equal(run({ reservation: released, action: "release", positionId: undefined }).changed, false);
});

test("rejects cross-account, stale-version and conflicting terminal transitions", () => {
  assert.throws(() => run({ expectedAccountId: "acct-02" }), { code: "FX_RESERVATION_ACCOUNT_SCOPE_MISMATCH" });
  assert.throws(() => run({ expectedVersion: 3 }), { code: "FX_RESERVATION_VERSION_CONFLICT" });
  const released = { ...reservation, status: "RELEASED", version: 5 };
  assert.throws(() => run({ reservation: released }), { code: "FX_RESERVATION_TERMINAL_CONFLICT" });
  const otherPosition = { ...reservation, status: "CONSUMED", version: 5, positionId: "paper-02" };
  assert.throws(() => run({ reservation: otherPosition }), { code: "FX_RESERVATION_TERMINAL_CONFLICT" });
});

test("rejects malformed records, unknown fields and invalid actions", () => {
  assert.throws(() => run({ action: "reopen", positionId: undefined }), { code: "INVALID_FX_RESERVATION_ACTION" });
  assert.throws(() => run({ reservation: { ...reservation, unexpected: true } }), { code: "UNEXPECTED_FX_RESERVATION_FIELD" });
  assert.throws(() => run({ reservation: { ...reservation, expiresAtMs: 1000 } }), { code: "INVALID_FX_RESERVATION_EXPIRY" });
  assert.throws(() => run({ positionId: undefined }), { code: "INVALID_FX_RESERVATION_POSITION" });
  assert.throws(() => run({ reservation: { ...reservation, version: Number.MAX_SAFE_INTEGER }, expectedVersion: Number.MAX_SAFE_INTEGER }), { code: "FX_RESERVATION_VERSION_OVERFLOW" });
});

test("rejects input accessors without invoking getters", () => {
  let invoked = false;
  const input = {
    reservation, expectedAccountId: "acct-01", expectedVersion: 4,
    action: "consume", nowMs: 4000, positionId: "paper-01"
  };
  Object.defineProperty(input, "expectedAccountId", {
    enumerable: true, get() { invoked = true; return "acct-01"; }
  });
  assert.throws(() => evaluateFxRiskReservationTransition(input), {
    code: "INVALID_FX_RESERVATION_TRANSITION_INPUT"
  });
  assert.equal(invoked, false);
});

test("rejects reservation accessors, symbols, and non-enumerable properties", () => {
  let invoked = false;
  const accessorReservation = { ...reservation };
  Object.defineProperty(accessorReservation, "status", {
    enumerable: true, get() { invoked = true; return "ACTIVE"; }
  });
  assert.throws(() => run({ reservation: accessorReservation }), {
    code: "INVALID_FX_RESERVATION_RECORD"
  });
  assert.equal(invoked, false);

  const symbolReservation = { ...reservation, [Symbol("hidden")]: true };
  assert.throws(() => run({ reservation: symbolReservation }), {
    code: "INVALID_FX_RESERVATION_RECORD"
  });

  const hiddenReservation = { ...reservation };
  Object.defineProperty(hiddenReservation, "hidden", { value: true });
  assert.throws(() => run({ reservation: hiddenReservation }), {
    code: "INVALID_FX_RESERVATION_RECORD"
  });
});

test("rejects symbol and non-enumerable properties on the outer input", () => {
  const symbolInput = {
    reservation, expectedAccountId: "acct-01", expectedVersion: 4,
    action: "consume", nowMs: 4000, positionId: "paper-01",
    [Symbol("hidden")]: true
  };
  assert.throws(() => evaluateFxRiskReservationTransition(symbolInput), {
    code: "INVALID_FX_RESERVATION_TRANSITION_INPUT"
  });

  const hiddenInput = {
    reservation, expectedAccountId: "acct-01", expectedVersion: 4,
    action: "consume", nowMs: 4000, positionId: "paper-01"
  };
  Object.defineProperty(hiddenInput, "hidden", { value: true });
  assert.throws(() => evaluateFxRiskReservationTransition(hiddenInput), {
    code: "INVALID_FX_RESERVATION_TRANSITION_INPUT"
  });
});
