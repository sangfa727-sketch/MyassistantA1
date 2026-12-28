import test from "node:test";
import assert from "node:assert/strict";
import { createAtomicWriteProposal, validateAtomicWriteResult } from "../lib/work-assistant/atomic-write-contract.mjs";

const input = (overrides = {}) => ({
  version: 1, operationId: "op-1",
  scope: { version: 1, actorId: "actor-1", tenantId: "tenant-1", resourceType: "work_context", resourceId: "ctx-1" },
  expectedRevision: 4,
  nextRecord: { actorId: "actor-1", tenantId: "tenant-1", revision: 5 },
  payloadDigest: "a".repeat(64), now: "2026-12-29T02:00:00Z",
  ...overrides
});
const proposal = (overrides = {}) => createAtomicWriteProposal(input(overrides));
const result = (status, actualRevision, overrides = {}) => ({
  version: 1, operationId: "op-1", status, expectedRevision: 4, actualRevision, ...overrides
});

test("creates an isolated tenant-scoped update proposal with next revision", () => {
  const source = input();
  const before = structuredClone(source);
  const created = createAtomicWriteProposal(source);
  assert.equal(created.expectedRevision, 4);
  assert.equal(created.nextRevision, 5);
  assert.equal(created.scope.tenantId, "tenant-1");
  assert.deepEqual(source, before);
  created.scope.tenantId = "tampered";
  assert.equal(source.scope.tenantId, "tenant-1");
});

test("supports create-if-absent using expected revision zero", () => {
  const created = proposal({
    expectedRevision: 0,
    nextRecord: { actorId: "actor-1", tenantId: "tenant-1", revision: 1 }
  });
  assert.equal(created.expectedRevision, 0);
  assert.equal(created.nextRevision, 1);
});

test("accepts a correctly bound applied outcome", () => {
  const p = proposal();
  assert.deepEqual(validateAtomicWriteResult(p, result("applied", 5)), {
    version: 1, operationId: "op-1", status: "applied", expectedRevision: 4, actualRevision: 5
  });
});

test("distinguishes revision conflict, missing update record and duplicate operation", () => {
  const p = proposal();
  assert.equal(validateAtomicWriteResult(p, result("conflict", 6)).status, "conflict");
  assert.equal(validateAtomicWriteResult(p, result("not_found", null)).status, "not_found");
  assert.equal(validateAtomicWriteResult(p, result("duplicate", 5)).status, "duplicate");
});

test("rejects cross-actor or cross-tenant record binding", () => {
  assert.throws(() => proposal({ nextRecord: { actorId: "actor-2", tenantId: "tenant-1", revision: 5 } }), /actor\/tenant/);
  assert.throws(() => proposal({ nextRecord: { actorId: "actor-1", tenantId: "tenant-2", revision: 5 } }), /actor\/tenant/);
});

test("rejects revision skips, negative revisions and overflow", () => {
  assert.throws(() => proposal({ nextRecord: { actorId: "actor-1", tenantId: "tenant-1", revision: 6 } }), /expectedRevision/);
  assert.throws(() => proposal({ expectedRevision: -1 }), /non-negative/);
  assert.throws(() => proposal({ expectedRevision: Number.MAX_SAFE_INTEGER }), /revision limit/);
});

test("rejects malformed digest, timestamp, identity and unsupported fields", () => {
  assert.throws(() => proposal({ payloadDigest: "bad" }), /SHA-256/);
  assert.throws(() => proposal({ now: "2026-02-30T00:00:00Z" }), /valid UTC/);
  assert.throws(() => proposal({ scope: { ...input().scope, tenantId: " " } }), /scope.tenantId/);
  assert.throws(() => createAtomicWriteProposal({ ...input(), unsafe: true }), /unsupported field/);
});

test("rejects accessors without invoking getters", () => {
  const hostile = input();
  let invoked = false;
  Object.defineProperty(hostile, "operationId", { enumerable: true, get() { invoked = true; return "attacker"; } });
  assert.throws(() => createAtomicWriteProposal(hostile), /accessor/);
  assert.equal(invoked, false);
});

test("rejects result operation, revision and status substitution", () => {
  const p = proposal();
  assert.throws(() => validateAtomicWriteResult(p, result("applied", 5, { operationId: "op-2" })), /operationId/);
  assert.throws(() => validateAtomicWriteResult(p, result("applied", 4)), /nextRevision/);
  assert.throws(() => validateAtomicWriteResult(p, result("conflict", 4)), /different existing revision/);
  assert.throws(() => validateAtomicWriteResult(p, result("not_found", null, { expectedRevision: 0 })), /does not match/);
  assert.throws(() => validateAtomicWriteResult(p, result("unknown", 5)), /status/);
});

test("rejects not_found for create and duplicate without a known revision", () => {
  const createProposal = proposal({ expectedRevision: 0, nextRecord: { actorId: "actor-1", tenantId: "tenant-1", revision: 1 } });
  assert.throws(() => validateAtomicWriteResult(createProposal, {
    version: 1, operationId: "op-1", status: "not_found", expectedRevision: 0, actualRevision: null
  }), /only valid for an update/);
  assert.throws(() => validateAtomicWriteResult(proposal(), result("duplicate", null)), /existing record revision/);
});

test("preserves Unicode actor and tenant identifiers", () => {
  const created = proposal({
    scope: { version: 1, actorId: "မောင်မောင်", tenantId: "ရှမ်း-ကုမ္ပဏီ", resourceType: "context", resourceId: "အလုပ်-၁" },
    nextRecord: { actorId: "မောင်မောင်", tenantId: "ရှမ်း-ကုမ္ပဏီ", revision: 5 }
  });
  assert.equal(created.scope.actorId, "မောင်မောင်");
  assert.equal(created.scope.tenantId, "ရှမ်း-ကုမ္ပဏီ");
});
