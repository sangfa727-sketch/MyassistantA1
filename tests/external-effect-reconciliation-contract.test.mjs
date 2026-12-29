import test from "node:test";
import assert from "node:assert/strict";
import { validateExternalEffectObservation } from "../lib/work-assistant/external-effect-reconciliation-contract.mjs";

const digest = "a".repeat(64);
const expected = {
  executionId: "exec-1", actorId: "actor-1", tenantId: "tenant-1",
  operationId: "exec-1:dispatch:1", payloadDigest: digest,
  idempotencyKey: "idem-1", now: "2026-12-30T12:00:00Z"
};
function observation(overrides = {}) {
  return {
    version: 1, executionId: expected.executionId, actorId: expected.actorId,
    tenantId: expected.tenantId, operationId: expected.operationId,
    payloadDigest: digest, idempotencyKey: expected.idempotencyKey,
    status: "not_accepted", sourceId: "dispatcher-primary",
    evidenceId: "evidence-001", providerOperationId: null,
    observedAt: "2026-12-30T11:59:30Z", checkedAt: "2026-12-30T11:59:45Z",
    ...overrides
  };
}

test("binds a fresh not-accepted observation to the exact operation", () => {
  const result = validateExternalEffectObservation(observation(), expected);
  assert.equal(result.status, "not_accepted");
  assert.equal(result.executionId, expected.executionId);
  assert.equal(result.payloadDigest, digest);
  assert.equal(Object.isFrozen(result), true);
});

test("accepts every explicit provider outcome without converting it to retry permission", () => {
  for (const status of ["not_started", "not_accepted", "accepted", "completed", "unknown"]) {
    assert.equal(validateExternalEffectObservation(observation({ status }), expected).status, status);
  }
});

test("normalizes digest casing and NFC text", () => {
  const result = validateExternalEffectObservation(observation({
    payloadDigest: digest.toUpperCase(), sourceId: "  dispatcher-primary  "
  }), expected);
  assert.equal(result.payloadDigest, digest);
  assert.equal(result.sourceId, "dispatcher-primary");
});

test("rejects cross-execution, actor, tenant, operation, and idempotency bindings", () => {
  for (const [field, value] of [
    ["executionId", "exec-other"], ["actorId", "actor-other"],
    ["tenantId", "tenant-other"], ["operationId", "op-other"],
    ["idempotencyKey", "idem-other"]
  ]) assert.throws(() => validateExternalEffectObservation(observation({ [field]: value }), expected), /does not match/);
});

test("rejects payload digest mismatch and malformed digest", () => {
  assert.throws(() => validateExternalEffectObservation(observation({ payloadDigest: "b".repeat(64) }), expected), /does not match/);
  assert.throws(() => validateExternalEffectObservation(observation({ payloadDigest: "bad" }), expected), /SHA-256/);
});

test("rejects unknown status and unsupported fields", () => {
  assert.throws(() => validateExternalEffectObservation(observation({ status: "probably_not_done" }), expected), /status is invalid/);
  assert.throws(() => validateExternalEffectObservation(observation({ trusted: true }), expected), /unsupported field/);
});

test("rejects stale evidence and invalid max age", () => {
  assert.throws(() => validateExternalEffectObservation(observation({
    observedAt: "2026-12-30T11:50:00Z", checkedAt: "2026-12-30T11:50:00Z"
  }), expected), /stale/);
  assert.throws(() => validateExternalEffectObservation(observation(), expected), /maxAgeMs/).not;
  assert.throws(() => validateExternalEffectObservation(observation({ maxAgeMs: 0 }), expected), /maxAgeMs/);
  assert.throws(() => validateExternalEffectObservation(observation({ maxAgeMs: 300001 }), expected), /maxAgeMs/);
});

test("rejects future checks and reversed observation timestamps", () => {
  assert.throws(() => validateExternalEffectObservation(observation({
    checkedAt: "2026-12-30T12:00:01Z"
  }), expected), /future/);
  assert.throws(() => validateExternalEffectObservation(observation({
    observedAt: "2026-12-30T11:59:50Z", checkedAt: "2026-12-30T11:59:40Z"
  }), expected), /predate/);
});

test("rejects invalid timestamps and invalid expected digest", () => {
  assert.throws(() => validateExternalEffectObservation(observation({ observedAt: "yesterday" }), expected), /valid UTC/);
  assert.throws(() => validateExternalEffectObservation(observation(), { ...expected, payloadDigest: "bad" }), /expected operation/);
});

test("rejects accessors without invoking them", () => {
  let invoked = false;
  const hostile = observation();
  Object.defineProperty(hostile, "status", { enumerable: true, get() { invoked = true; return "not_accepted"; } });
  assert.throws(() => validateExternalEffectObservation(hostile, expected), /accessor/);
  assert.equal(invoked, false);
});

test("rejects non-plain inputs and expected records", () => {
  assert.throws(() => validateExternalEffectObservation(new Date(), expected), /plain object/);
  assert.throws(() => validateExternalEffectObservation(observation(), Object.create({ ...expected })), /plain object/);
});

test("does not claim source authentication or provider truth", () => {
  const result = validateExternalEffectObservation(observation({ status: "unknown" }), expected);
  assert.equal(result.status, "unknown");
  assert.equal(result.sourceId, "dispatcher-primary");
});
