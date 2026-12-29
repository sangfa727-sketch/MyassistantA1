import test from "node:test";
import assert from "node:assert/strict";
import { createApprovalConsumption, consumeApprovalEvidence } from "../lib/work-assistant/approval-consumption-contract.mjs";

const now = "2026-12-29T04:00:00Z";
const digest = "a".repeat(64);
const approvalRecord = {
  version: 1, approvalId: "approval-1", requestId: "request-1", actorId: "user-1", tenantId: "tenant-a",
  taskId: "pay-invoice", capabilityId: "payment.submit", effect: "financial_action",
  approvalLevel: "elevated_confirmation", resource: { type: "invoice", id: "inv-1" },
  payloadDigest: digest, decision: "approved", approverId: "manager-1",
  decidedAt: "2026-12-29T03:00:00Z", expiresAt: "2026-12-29T05:00:00Z"
};
const create = (overrides = {}) => createApprovalConsumption({ version: 1, approvalRecord, now, ...overrides });
const command = (record, overrides = {}) => ({
  version: 1, record, expectedRevision: record.revision, operationId: "operation-1",
  actorId: "user-1", tenantId: "tenant-a", taskId: "pay-invoice",
  capabilityId: "payment.submit", effect: "financial_action",
  resource: { type: "invoice", id: "inv-1" }, payloadDigest: digest, now, ...overrides
});

test("creates a single-use snapshot only from currently valid approved evidence", () => {
  const record = create();
  assert.equal(record.status, "available");
  assert.equal(record.revision, 1);
  assert.equal(record.approvalId, "approval-1");
  assert.throws(() => create({ approvalRecord: { ...approvalRecord, decision: "denied" } }), /only approved evidence/);
});

test("consumes approval once and returns a stable duplicate for the same operation and digest", () => {
  const record = create();
  const first = consumeApprovalEvidence(command(record));
  assert.equal(first.status, "consumed");
  assert.equal(first.record.revision, 2);
  assert.equal(first.record.operationId, "operation-1");
  const duplicate = consumeApprovalEvidence(command(first.record, { expectedRevision: 2 }));
  assert.equal(duplicate.status, "duplicate");
  assert.deepEqual(duplicate.record, first.record);
});

test("preserves same-operation idempotency and replay rejection after approval expiry", () => {
  const first = consumeApprovalEvidence(command(create()));
  const expiredAt = "2026-12-29T05:00:00Z";
  const duplicate = consumeApprovalEvidence(command(first.record, {
    expectedRevision: 1,
    now: expiredAt
  }));
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.consumed, true);
  assert.deepEqual(duplicate.record, first.record);

  const replay = consumeApprovalEvidence(command(first.record, {
    expectedRevision: 1,
    operationId: "operation-2",
    now: expiredAt
  }));
  assert.equal(replay.status, "replay_rejected");
  assert.equal(replay.consumed, false);
  assert.deepEqual(replay.record, first.record);
});

test("rejects reuse by another operation or payload digest", () => {
  const first = consumeApprovalEvidence(command(create()));
  assert.equal(consumeApprovalEvidence(command(first.record, { expectedRevision: 2, operationId: "operation-2" })).status, "replay_rejected");
  assert.equal(consumeApprovalEvidence(command(first.record, { expectedRevision: 2, payloadDigest: "b".repeat(64) })).status, "binding_mismatch");
});

test("blocks cross-actor, cross-tenant, task, capability, resource and effect substitution", () => {
  const record = create();
  for (const overrides of [
    { actorId: "user-2" }, { tenantId: "tenant-b" }, { taskId: "other-task" },
    { capabilityId: "other.capability" }, { resource: { type: "invoice", id: "inv-2" } },
    { effect: "draft_write" }
  ]) assert.equal(consumeApprovalEvidence(command(record, overrides)).status, "binding_mismatch");
});

test("rejects stale revisions and evidence outside its validity window", () => {
  const record = create();
  assert.equal(consumeApprovalEvidence(command(record, { expectedRevision: 2 })).status, "revision_conflict");
  assert.equal(consumeApprovalEvidence(command(record, { now: "2026-12-29T05:00:00Z" })).status, "approval_expired_or_not_yet_valid");
  assert.equal(consumeApprovalEvidence(command(record, { now: "2026-12-29T02:59:59Z" })).status, "approval_expired_or_not_yet_valid");
});

test("rejects forged consumed snapshots with invalid revision or consumption timestamps", () => {
  const first = consumeApprovalEvidence(command(create()));
  assert.throws(() => consumeApprovalEvidence(command({
    ...first.record,
    revision: 1
  })), /advanced revision/);
  assert.throws(() => consumeApprovalEvidence(command({
    ...first.record,
    consumedAt: "2026-12-29T02:59:59Z"
  })), /validity window/);
  assert.throws(() => consumeApprovalEvidence(command({
    ...first.record,
    consumedAt: "2026-12-29T05:00:00Z"
  })), /validity window/);
});

test("rejects malformed, unknown and accessor properties without invoking getters", () => {
  assert.throws(() => create({ approvalRecord: { ...approvalRecord, extra: true } }), /unsupported field/);
  const record = create();
  const hostile = command(record);
  let invoked = false;
  Object.defineProperty(hostile, "operationId", { enumerable: true, get() { invoked = true; return "evil"; } });
  assert.throws(() => consumeApprovalEvidence(hostile), /accessor/);
  assert.equal(invoked, false);
});

test("does not mutate inputs and produces deterministic state transitions", () => {
  const record = create();
  const input = command(record);
  const before = structuredClone(input);
  const first = consumeApprovalEvidence(input);
  const second = consumeApprovalEvidence(input);
  assert.deepEqual(first, second);
  assert.deepEqual(input, before);
});
