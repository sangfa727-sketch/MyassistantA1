import test from "node:test";
import assert from "node:assert/strict";
import { dispatchAuthorizedTask, validateTaskDispatcher } from "../lib/work-assistant/authorized-task-dispatch-port.mjs";
import { createApprovalConsumption, consumeApprovalEvidence } from "../lib/work-assistant/approval-consumption-contract.mjs";

const now = "2026-12-29T10:04:00Z";
const digest = "a".repeat(64);
const identity = {
  version: 1, issuer: "https://auth.example.test", audience: "a1-api", subjectId: "user-1",
  tenantId: "tenant-a", sessionId: "session-1", tokenId: "token-1",
  issuedAt: "2026-12-29T09:00:00Z", authenticatedAt: "2026-12-29T09:00:00Z",
  expiresAt: "2026-12-29T11:00:00Z"
};
const membership = {
  version: 1, membershipId: "membership-1", actorId: "user-1", tenantId: "tenant-a",
  status: "active", role: "owner", validFrom: "2026-12-01T00:00:00Z", validUntil: "2027-01-01T00:00:00Z"
};
const action = {
  taskId: "create-note", capabilityId: "notes.create", effect: "draft_write",
  resource: { type: "note", id: "note-1" }, payloadDigest: digest
};
const capability = {
  id: "notes.create", name: "Create note", description: "Create a draft note",
  intents: ["recordkeeping"], effect: "draft_write", approval: "user_confirmation", enabled: true
};
const permissionRequest = {
  version: 1, requestId: "req-1", actorId: "user-1", tenantId: "tenant-a", taskId: "create-note",
  capabilityId: "notes.create", effect: "draft_write", approvalLevel: "user_confirmation",
  resource: { type: "note", id: "note-1" }, payloadDigest: digest,
  createdAt: "2026-12-29T10:00:00Z", expiresAt: "2026-12-29T10:10:00Z"
};
const approvalRecord = {
  version: 1, approvalId: "approval-1", requestId: "req-1", actorId: "user-1", tenantId: "tenant-a",
  taskId: "create-note", capabilityId: "notes.create", effect: "draft_write",
  approvalLevel: "user_confirmation", resource: { type: "note", id: "note-1" },
  payloadDigest: digest, decision: "approved", approverId: "user-1",
  decidedAt: "2026-12-29T10:02:00Z", expiresAt: "2026-12-29T10:08:00Z"
};
const approvalConsumptionRecord = createApprovalConsumption({ version: 1, approvalRecord, now });
const authorizationInput = () => ({
  version: 1, identity, membership,
  requestedScope: { version: 1, actorId: "user-1", tenantId: "tenant-a", sessionId: "session-1", resourceType: "note", resourceId: "note-1" },
  capabilityCatalog: { version: 1, capabilities: [capability] },
  action, permissionRequest, approvalRecord, now
});
const execution = (overrides = {}) => ({
  version: 1, executionId: "exec-1", actorId: "user-1", tenantId: "tenant-a",
  taskId: "create-note", capabilityId: "notes.create", effect: "draft_write",
  resource: { type: "note", id: "note-1" }, payloadDigest: digest,
  idempotencyKey: "tenant-a:exec-1", status: "running", attempt: 1, revision: 3,
  workerId: "worker-1", leaseExpiresAt: "2026-12-29T10:09:00Z", ...overrides
});
const input = (overrides = {}) => ({ version: 1, authorizationInput: authorizationInput(), execution: execution(), approvalConsumptionRecord, approvalConsumptionExpectedRevision: 1, now, ...overrides });
const success = (request) => ({
  version: 1, status: "accepted", executionId: request.executionId,
  idempotencyKey: request.idempotencyKey, dispatchId: "dispatch-1"
});
const dispatcher = (run) => ({ version: 1, dispatch: run });
const durableAdapter = (run) => ({ version: 1, consumeApproval: run });

test("dispatches exactly one immutable request only after authorization and execution binding", async () => {
  let calls = 0;
  let received;
  const port = dispatcher(async (request) => { calls++; received = request; return success(request); });
  const result = await dispatchAuthorizedTask(port, input());
  assert.equal(result.status, "dispatched");
  assert.equal(result.dispatchId, "dispatch-1");
  assert.equal(calls, 1);
  assert.equal(received.authorization.approvalStatus, "approved");
  assert.equal(received.approvalConsumption.status, "consumed");
  assert.equal(received.approvalConsumption.record.operationId, "exec-1");
  assert.equal(result.approvalConsumption.status, "consumed");
  assert.equal(Object.isFrozen(received), true);
  assert.equal(Object.isFrozen(received.resource), true);
});

test("does not call dispatcher when authorization is denied", async () => {
  let calls = 0;
  const port = dispatcher(async () => { calls++; });
  const denied = input({ authorizationInput: { ...authorizationInput(), membership: { ...membership, status: "suspended" } } });
  const result = await dispatchAuthorizedTask(port, denied);
  assert.equal(result.status, "blocked");
  assert.equal(calls, 0);
});

test("blocks execution identity, resource, task, capability and digest substitution", async () => {
  let calls = 0;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  for (const override of [
    { actorId: "other-user" }, { tenantId: "tenant-b" }, { taskId: "other-task" },
    { capabilityId: "other.capability" }, { payloadDigest: "b".repeat(64) },
    { resource: { type: "note", id: "note-2" } }
  ]) {
    const result = await dispatchAuthorizedTask(port, input({ execution: execution(override) }));
    assert.equal(result.status, "blocked");
    assert.equal(result.reason, "execution_authorization_mismatch");
  }
  assert.equal(calls, 0);
});

test("binds authorization evaluation time to the dispatch time", async () => {
  let calls = 0;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  const stale = input({ now: "2026-12-29T10:07:00Z" });
  await assert.rejects(() => dispatchAuthorizedTask(port, stale), /authorization time must exactly match/);
  assert.equal(calls, 0);
});

test("requires a running execution with a live worker lease", async () => {
  const port = dispatcher(async (request) => success(request));
  await assert.rejects(() => dispatchAuthorizedTask(port, input({ execution: execution({ status: "claimed" }) })), /running record/);
  await assert.rejects(() => dispatchAuthorizedTask(port, input({ execution: execution({ leaseExpiresAt: now }) })), /lease has expired/);
  await assert.rejects(() => dispatchAuthorizedTask(port, input({ execution: execution({ workerId: "" }) })), /workerId/);
});

test("validates dispatcher shape without invoking its method", () => {
  let calls = 0;
  const port = dispatcher(() => { calls++; });
  assert.deepEqual(validateTaskDispatcher(port), { version: 1, supportedOperations: ["authorized_task_dispatch"] });
  assert.equal(calls, 0);
  assert.throws(() => validateTaskDispatcher({ version: 2, dispatch() {} }), /version/);
  const hostile = { version: 1 };
  Object.defineProperty(hostile, "dispatch", { get() { calls++; return () => {}; } });
  assert.throws(() => validateTaskDispatcher(hostile), /data-method/);
  assert.equal(calls, 0);
});

test("supports class prototype dispatch methods and preserves this binding", async () => {
  class Port {
    constructor() { this.calls = 0; this.version = 1; }
    async dispatch(request) { this.calls++; return success(request); }
  }
  const port = new Port();
  const result = await dispatchAuthorizedTask(port, input());
  assert.equal(result.status, "dispatched");
  assert.equal(port.calls, 1);
});

test("propagates ambiguous failures without retrying", async () => {
  let calls = 0;
  const port = dispatcher(async () => { calls++; throw new Error("transport outcome unknown"); });
  await assert.rejects(() => dispatchAuthorizedTask(port, input()), /outcome unknown/);
  assert.equal(calls, 1);
});

test("attaches the consumed snapshot to ambiguous dispatch errors for reconciliation", async () => {
  const port = dispatcher(async () => { throw new Error("transport outcome unknown"); });
  await assert.rejects(async () => {
    try {
      await dispatchAuthorizedTask(port, input());
    } catch (error) {
      assert.equal(error.approvalConsumption.status, "consumed");
      assert.equal(error.approvalConsumption.record.operationId, "exec-1");
      throw error;
    }
  }, /transport outcome unknown/);
});

test("rejects mismatched dispatcher acknowledgements", async () => {
  const port = dispatcher(async (request) => ({ ...success(request), executionId: "other-execution" }));
  await assert.rejects(() => dispatchAuthorizedTask(port, input()), /invalid or mismatched result/);
});

test("allows read-only dispatch without approval consumption", async () => {
  let calls = 0;
  const readCapability = { ...capability, id: "notes.read", effect: "read_only", approval: "none" };
  const readAction = { ...action, capabilityId: "notes.read", effect: "read_only" };
  const readRequest = { ...permissionRequest, capabilityId: "notes.read", effect: "read_only", approvalLevel: "none" };
  const auth = authorizationInput();
  auth.capabilityCatalog = { version: 1, capabilities: [readCapability] };
  auth.action = readAction;
  auth.permissionRequest = readRequest;
  auth.approvalRecord = null;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  const result = await dispatchAuthorizedTask(port, input({
    authorizationInput: auth,
    execution: execution({ capabilityId: "notes.read", effect: "read_only" }),
    approvalConsumptionRecord: null
  }));
  assert.equal(result.status, "dispatched");
  assert.equal(result.approvalConsumption, null);
  assert.equal(calls, 1);
});

test("requires matching single-use consumption before invoking dispatcher", async () => {
  let calls = 0;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  const missing = await dispatchAuthorizedTask(port, input({ approvalConsumptionRecord: null }));
  assert.equal(missing.status, "blocked");
  assert.equal(missing.reason, "approval_consumption_required");
  assert.equal(calls, 0);
  const wrongEvidence = { ...approvalConsumptionRecord, approvalId: "other-approval" };
  const mismatch = await dispatchAuthorizedTask(port, input({ approvalConsumptionRecord: wrongEvidence }));
  assert.equal(mismatch.reason, "approval_consumption_evidence_mismatch");
  assert.equal(calls, 0);
});

test("rejects replay under another execution and allows same-execution idempotent retry", async () => {
  let calls = 0;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  const consumed = consumeApprovalEvidence({
    version: 1, record: approvalConsumptionRecord, expectedRevision: 1,
    operationId: "exec-1", actorId: "user-1", tenantId: "tenant-a", taskId: "create-note",
    capabilityId: "notes.create", effect: "draft_write", resource: { type: "note", id: "note-1" },
    payloadDigest: digest, now
  }).record;
  const duplicate = await dispatchAuthorizedTask(port, input({ approvalConsumptionRecord: consumed }));
  assert.equal(duplicate.status, "dispatched");
  assert.equal(duplicate.approvalConsumption.status, "duplicate");
  assert.equal(calls, 1);
  const replay = await dispatchAuthorizedTask(port, input({
    execution: execution({ executionId: "exec-2", idempotencyKey: "tenant-a:exec-2" }),
    approvalConsumptionRecord: consumed
  }));
  assert.equal(replay.status, "blocked");
  assert.equal(replay.reason, "approval_consumption_replay_rejected");
  assert.equal(calls, 1);
});

test("blocks stale consumption revisions and rejects accessor-backed revision without dispatch", async () => {
  let calls = 0;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  const stale = await dispatchAuthorizedTask(port, input({
    approvalConsumptionRecord, approvalConsumptionExpectedRevision: 2
  }));
  assert.equal(stale.status, "blocked");
  assert.equal(stale.reason, "approval_consumption_revision_conflict");
  const hostile = { ...approvalConsumptionRecord };
  Object.defineProperty(hostile, "revision", { enumerable: true, get() { throw new Error("getter invoked"); } });
  await assert.rejects(() => dispatchAuthorizedTask(port, input({ approvalConsumptionRecord: hostile })), /unsupported field or accessor/);
  assert.equal(calls, 0);
});

test("rejects accessors and unsupported envelope fields without invoking getters", async () => {
  let invoked = false;
  const hostile = input();
  Object.defineProperty(hostile, "bypass", { enumerable: true, get() { invoked = true; return true; } });
  const port = dispatcher(async (request) => success(request));
  await assert.rejects(() => dispatchAuthorizedTask(port, hostile), /unsupported field or accessor/);
  assert.equal(invoked, false);
});


test("durably consumes approval before dispatch and passes the committed snapshot", async () => {
  const order = [];
  const adapter = durableAdapter(async (request) => {
    order.push("consume");
    assert.equal(request.operationId, "exec-1");
    assert.equal(request.expectedRevision, 1);
    const consumed = consumeApprovalEvidence({
      version: 1, record: request.record, expectedRevision: request.expectedRevision,
      operationId: request.operationId, actorId: request.actorId, tenantId: request.tenantId,
      taskId: request.taskId, capabilityId: request.capabilityId, effect: request.effect,
      resource: request.resource, payloadDigest: request.payloadDigest, now: request.now
    });
    return { version: 1, status: "consumed", approvalId: request.approvalId, tenantId: request.tenantId,
      expectedRevision: request.expectedRevision, operationId: request.operationId,
      payloadDigest: request.payloadDigest, record: consumed.record };
  });
  const port = dispatcher(async (request) => { order.push("dispatch"); assert.equal(request.approvalConsumption.status, "consumed"); return success(request); });
  const result = await dispatchAuthorizedTask(port, input({ approvalConsumptionAdapter: adapter }));
  assert.equal(result.status, "dispatched");
  assert.deepEqual(order, ["consume", "dispatch"]);
});

test("durable consumption rejection blocks dispatch", async () => {
  let calls = 0;
  const adapter = durableAdapter(async (request) => ({
    version: 1, status: "revision_conflict", approvalId: request.approvalId, tenantId: request.tenantId,
    expectedRevision: request.expectedRevision, operationId: request.operationId,
    payloadDigest: request.payloadDigest, record: { ...request.record, revision: 2 }
  }));
  const port = dispatcher(async (request) => { calls++; return success(request); });
  const result = await dispatchAuthorizedTask(port, input({ approvalConsumptionAdapter: adapter }));
  assert.equal(result.status, "blocked");
  assert.equal(result.reason, "approval_consumption_revision_conflict");
  assert.equal(calls, 0);
});

test("durable adapter failures propagate before dispatch without retry", async () => {
  let consumes = 0;
  let dispatches = 0;
  const adapter = durableAdapter(async () => { consumes++; throw new Error("durable store unavailable"); });
  const port = dispatcher(async (request) => { dispatches++; return success(request); });
  await assert.rejects(() => dispatchAuthorizedTask(port, input({ approvalConsumptionAdapter: adapter })), /durable store unavailable/);
  assert.equal(consumes, 1);
  assert.equal(dispatches, 0);
});

test("durable same-operation duplicate can dispatch for idempotent reconciliation", async () => {
  let calls = 0;
  const adapter = durableAdapter(async (request) => {
    const consumedRecord = consumeApprovalEvidence({
      version: 1, record: request.record, expectedRevision: request.expectedRevision,
      operationId: request.operationId, actorId: request.actorId, tenantId: request.tenantId,
      taskId: request.taskId, capabilityId: request.capabilityId, effect: request.effect,
      resource: request.resource, payloadDigest: request.payloadDigest, now: request.now
    }).record;
    return { version: 1, status: "duplicate", approvalId: request.approvalId, tenantId: request.tenantId,
      expectedRevision: request.expectedRevision, operationId: request.operationId,
      payloadDigest: request.payloadDigest, record: consumedRecord };
  });
  const port = dispatcher(async (request) => { calls++; assert.equal(request.approvalConsumption.status, "duplicate"); return success(request); });
  const result = await dispatchAuthorizedTask(port, input({ approvalConsumptionAdapter: adapter }));
  assert.equal(result.status, "dispatched");
  assert.equal(result.approvalConsumption.status, "duplicate");
  assert.equal(calls, 1);
});

test("rejects invalid durable adapter before dispatch", async () => {
  let calls = 0;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  await assert.rejects(() => dispatchAuthorizedTask(port, input({ approvalConsumptionAdapter: { version: 2, consumeApproval() {} } })), /version/);
  assert.equal(calls, 0);
});

test("does not require durable adapter for approval-free read-only dispatch", async () => {
  let calls = 0;
  const readCapability = { ...capability, id: "notes.read", effect: "read_only", approval: "none" };
  const readAction = { ...action, capabilityId: "notes.read", effect: "read_only" };
  const readRequest = { ...permissionRequest, capabilityId: "notes.read", effect: "read_only", approvalLevel: "none" };
  const auth = authorizationInput();
  auth.capabilityCatalog = { version: 1, capabilities: [readCapability] };
  auth.action = readAction;
  auth.permissionRequest = readRequest;
  auth.approvalRecord = null;
  const port = dispatcher(async (request) => { calls++; return success(request); });
  const result = await dispatchAuthorizedTask(port, input({
    authorizationInput: auth, execution: execution({ capabilityId: "notes.read", effect: "read_only" }),
    approvalConsumptionRecord: null, approvalConsumptionAdapter: { invalid: true }
  }));
  assert.equal(result.status, "dispatched");
  assert.equal(calls, 1);
});
