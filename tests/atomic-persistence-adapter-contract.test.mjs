import test from "node:test";
import assert from "node:assert/strict";
import { applyAtomicWrite, validateAtomicPersistenceAdapter } from "../lib/work-assistant/atomic-persistence-adapter-contract.mjs";

const proposal = (overrides = {}) => ({
  version: 1, operationId: "op-1",
  scope: { version: 1, actorId: "actor-1", tenantId: "tenant-1", resourceType: "work_context", resourceId: "ctx-1" },
  expectedRevision: 4, nextRevision: 5, payloadDigest: "a".repeat(64), createdAt: "2026-12-29T02:00:00Z",
  ...overrides
});
const applied = (request) => ({
  version: 1, operationId: request.operationId, status: "applied",
  expectedRevision: request.expectedRevision, actualRevision: request.nextRevision
});

test("validates adapter port without invoking its write method", () => {
  let called = false;
  const adapter = { version: 1, async applyAtomicWrite() { called = true; } };
  assert.deepEqual(validateAtomicPersistenceAdapter(adapter), { version: 1, supportedOperations: ["atomic_write"] });
  assert.equal(called, false);
});

test("dispatches one immutable, normalized request and validates applied result", async () => {
  let calls = 0;
  const adapter = { version: 1, async applyAtomicWrite(request) {
    calls += 1;
    assert.equal(Object.isFrozen(request), true);
    assert.equal(Object.isFrozen(request.scope), true);
    assert.equal(request.scope.tenantId, "tenant-1");
    return applied(request);
  }};
  const source = proposal();
  const result = await applyAtomicWrite(adapter, source);
  assert.equal(calls, 1);
  assert.equal(result.status, "applied");
  assert.equal(source.scope.tenantId, "tenant-1");
});

test("supports class prototype methods and preserves adapter this binding", async () => {
  class Adapter {
    constructor() { this.version = 1; this.calls = 0; }
    async applyAtomicWrite(request) { this.calls += 1; return applied(request); }
  }
  const adapter = new Adapter();
  assert.equal((await applyAtomicWrite(adapter, proposal())).status, "applied");
  assert.equal(adapter.calls, 1);
});

test("returns normalized conflict and duplicate outcomes without retrying", async () => {
  let calls = 0;
  const adapter = { version: 1, async applyAtomicWrite(request) {
    calls += 1;
    return { version: 1, operationId: request.operationId, status: "conflict",
      expectedRevision: request.expectedRevision, actualRevision: 6 };
  }};
  assert.equal((await applyAtomicWrite(adapter, proposal())).status, "conflict");
  const duplicateAdapter = { version: 1, async applyAtomicWrite(request) {
    calls += 1;
    return { version: 1, operationId: request.operationId, status: "duplicate",
      expectedRevision: request.expectedRevision, actualRevision: request.nextRevision };
  }};
  assert.equal((await applyAtomicWrite(duplicateAdapter, proposal())).status, "duplicate");
  assert.equal(calls, 2);
});

test("rejects invalid adapter shape and version", () => {
  assert.throws(() => validateAtomicPersistenceAdapter(null), /object/);
  assert.throws(() => validateAtomicPersistenceAdapter({ version: 2, applyAtomicWrite() {} }), /version/);
  assert.throws(() => validateAtomicPersistenceAdapter({ version: 1 }), /required/);
  const accessor = { version: 1 };
  Object.defineProperty(accessor, "applyAtomicWrite", { get() { throw new Error("getter executed"); } });
  assert.throws(() => validateAtomicPersistenceAdapter(accessor), /accessor/);
});

test("rejects malformed proposal before calling adapter", async () => {
  let calls = 0;
  const adapter = { version: 1, applyAtomicWrite() { calls += 1; } };
  await assert.rejects(applyAtomicWrite(adapter, proposal({ nextRevision: 7 })), /proposal revisions/);
  await assert.rejects(applyAtomicWrite(adapter, proposal({ scope: { ...proposal().scope, tenantId: "" } })), /scope.tenantId/);
  assert.equal(calls, 0);
});

test("rejects adapter result substitution and invalid outcomes", async () => {
  const adapter = { version: 1, async applyAtomicWrite(request) {
    return { ...applied(request), operationId: "other-operation" };
  }};
  await assert.rejects(applyAtomicWrite(adapter, proposal()), /operationId/);
});

test("propagates adapter failures and does not retry ambiguous writes", async () => {
  let calls = 0;
  const failure = new Error("connection lost after request");
  const adapter = { version: 1, async applyAtomicWrite() { calls += 1; throw failure; } };
  await assert.rejects(applyAtomicWrite(adapter, proposal()), (error) => error === failure);
  assert.equal(calls, 1);
});

test("rejects proposal accessors without invoking them", async () => {
  let invoked = false;
  const hostile = proposal();
  Object.defineProperty(hostile, "operationId", { enumerable: true, get() { invoked = true; return "bad"; } });
  const adapter = { version: 1, applyAtomicWrite() { throw new Error("must not execute"); } };
  await assert.rejects(applyAtomicWrite(adapter, hostile), /accessors/);
  assert.equal(invoked, false);
});

test("rejects nested scope accessors without invoking them", async () => {
  let invoked = false;
  const hostileScope = { version: 1, actorId: "actor-1", resourceType: "work_context", resourceId: "ctx-1" };
  Object.defineProperty(hostileScope, "tenantId", { enumerable: true, get() { invoked = true; return "tenant-1"; } });
  const adapter = { version: 1, applyAtomicWrite() { throw new Error("must not execute"); } };
  await assert.rejects(applyAtomicWrite(adapter, proposal({ scope: hostileScope })), /accessors/);
  assert.equal(invoked, false);
});
