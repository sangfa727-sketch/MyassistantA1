import test from "node:test";
import assert from "node:assert/strict";
import { createApprovalConsumption, consumeApprovalEvidence } from "../lib/work-assistant/approval-consumption-contract.mjs";
import { consumeApprovalEvidenceDurably, validateApprovalConsumptionAdapter } from "../lib/work-assistant/approval-consumption-persistence-port.mjs";

const now = "2026-12-29T04:00:00Z";
const digest = "a".repeat(64);
const approvalRecord = {
  version: 1, approvalId: "approval-1", requestId: "request-1", actorId: "user-1", tenantId: "tenant-a",
  taskId: "pay-invoice", capabilityId: "payment.submit", effect: "financial_action",
  approvalLevel: "elevated_confirmation", resource: { type: "invoice", id: "inv-1" },
  payloadDigest: digest, decision: "approved", approverId: "manager-1",
  decidedAt: "2026-12-29T03:00:00Z", expiresAt: "2026-12-29T05:00:00Z"
};
const record = createApprovalConsumption({ version: 1, approvalRecord, now });
const command = (overrides = {}) => ({
  version: 1, record, expectedRevision: 1, operationId: "execution-1",
  actorId: "user-1", tenantId: "tenant-a", taskId: "pay-invoice",
  capabilityId: "payment.submit", effect: "financial_action",
  resource: { type: "invoice", id: "inv-1" }, payloadDigest: digest, now, ...overrides
});
function apply(request, overrides = {}) {
  const outcome = consumeApprovalEvidence({
    version: 1, record: request.record, expectedRevision: request.expectedRevision,
    operationId: request.operationId, actorId: request.actorId, tenantId: request.tenantId,
    taskId: request.taskId, capabilityId: request.capabilityId, effect: request.effect,
    resource: request.resource, payloadDigest: request.payloadDigest, now: request.now
  });
  return {
    version: 1, status: outcome.status, approvalId: request.approvalId, tenantId: request.tenantId,
    expectedRevision: request.expectedRevision, operationId: request.operationId,
    payloadDigest: request.payloadDigest, record: outcome.record, ...overrides
  };
}

test("validates durable adapter shape without invoking its operation", () => {
  let calls = 0;
  const adapter = { version: 1, async consumeApproval() { calls += 1; } };
  assert.deepEqual(validateApprovalConsumptionAdapter(adapter), {
    version: 1, supportedOperations: ["atomic_approval_consumption"]
  });
  assert.equal(calls, 0);
});

test("dispatches one frozen tenant-bound request and validates consumed result", async () => {
  let calls = 0;
  const adapter = { version: 1, async consumeApproval(request) {
    calls += 1;
    assert.equal(Object.isFrozen(request), true);
    assert.equal(Object.isFrozen(request.record), true);
    assert.equal(Object.isFrozen(request.resource), true);
    return apply(request);
  }};
  const result = await consumeApprovalEvidenceDurably(adapter, command());
  assert.equal(calls, 1);
  assert.equal(result.status, "consumed");
  assert.equal(result.record.revision, 2);
  assert.equal(result.record.operationId, "execution-1");
});

test("supports class prototype adapters and preserves this binding", async () => {
  class Adapter {
    constructor() { this.version = 1; this.calls = 0; }
    async consumeApproval(request) { this.calls += 1; return apply(request); }
  }
  const adapter = new Adapter();
  assert.equal((await consumeApprovalEvidenceDurably(adapter, command())).status, "consumed");
  assert.equal(adapter.calls, 1);
});

test("accepts durable same-operation duplicate with the original expected revision", async () => {
  const consumed = consumeApprovalEvidence({
    version: 1, record, expectedRevision: 1, operationId: "execution-1",
    actorId: "user-1", tenantId: "tenant-a", taskId: "pay-invoice",
    capabilityId: "payment.submit", effect: "financial_action",
    resource: { type: "invoice", id: "inv-1" }, payloadDigest: digest, now
  }).record;
  const adapter = { version: 1, async consumeApproval(request) {
    return apply({ ...request, record: consumed });
  }};
  const result = await consumeApprovalEvidenceDurably(adapter, command());
  assert.equal(result.status, "duplicate");
  assert.equal(result.record.revision, 2);
});

test("validates stale-revision and replay outcomes against returned durable state", async () => {
  const newer = { ...record, revision: 2 };
  const conflictAdapter = { version: 1, async consumeApproval(request) {
    return { version: 1, status: "revision_conflict", approvalId: request.approvalId,
      tenantId: request.tenantId, expectedRevision: request.expectedRevision,
      operationId: request.operationId, payloadDigest: request.payloadDigest, record: newer };
  }};
  const conflict = await consumeApprovalEvidenceDurably(conflictAdapter, command());
  assert.equal(conflict.status, "revision_conflict");

  const consumedByOther = consumeApprovalEvidence({
    version: 1, record, expectedRevision: 1, operationId: "another-execution",
    actorId: "user-1", tenantId: "tenant-a", taskId: "pay-invoice",
    capabilityId: "payment.submit", effect: "financial_action",
    resource: { type: "invoice", id: "inv-1" }, payloadDigest: digest, now
  }).record;
  const replayAdapter = { version: 1, async consumeApproval(request) {
    return { version: 1, status: "replay_rejected", approvalId: request.approvalId,
      tenantId: request.tenantId, expectedRevision: request.expectedRevision,
      operationId: request.operationId, payloadDigest: request.payloadDigest, record: consumedByOther };
  }};
  const replay = await consumeApprovalEvidenceDurably(replayAdapter, command());
  assert.equal(replay.status, "replay_rejected");
});

test("validates a tenant/action mismatch outcome without accepting consumption", async () => {
  let calls = 0;
  const adapter = { version: 1, async consumeApproval(request) { calls += 1; return apply(request); }};
  const result = await consumeApprovalEvidenceDurably(adapter, command({ tenantId: "tenant-b" }));
  assert.equal(result.status, "binding_mismatch");
  assert.equal(calls, 1);
});

test("rejects malformed adapter, unsupported result binding and missing record", async () => {
  assert.throws(() => validateApprovalConsumptionAdapter({ version: 2, consumeApproval() {} }), /version/);
  const mismatch = { version: 1, async consumeApproval(request) {
    return { ...apply(request), tenantId: "tenant-b" };
  }};
  await assert.rejects(consumeApprovalEvidenceDurably(mismatch, command()), /binding does not match/);
  const missing = { version: 1, async consumeApproval(request) {
    return { version: 1, status: "not_found", approvalId: request.approvalId,
      tenantId: request.tenantId, expectedRevision: request.expectedRevision,
      operationId: request.operationId, payloadDigest: request.payloadDigest, record: {} };
  }};
  await assert.rejects(consumeApprovalEvidenceDurably(missing, command()), /must not include a record/);
});

test("propagates ambiguous failures and never retries automatically", async () => {
  let calls = 0;
  const failure = new Error("connection lost after commit");
  const adapter = { version: 1, async consumeApproval() { calls += 1; throw failure; }};
  await assert.rejects(consumeApprovalEvidenceDurably(adapter, command()), (error) => error === failure);
  assert.equal(calls, 1);
});

test("rejects accessors before adapter invocation without invoking getters", async () => {
  let invoked = false;
  const hostile = command();
  Object.defineProperty(hostile, "operationId", { enumerable: true, get() { invoked = true; return "evil"; } });
  let calls = 0;
  const adapter = { version: 1, async consumeApproval() { calls += 1; }};
  await assert.rejects(consumeApprovalEvidenceDurably(adapter, hostile), /accessor/);
  assert.equal(invoked, false);
  assert.equal(calls, 0);
});
