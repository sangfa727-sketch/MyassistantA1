import test from "node:test";
import assert from "node:assert/strict";
import { coordinateDurableExecution } from "../lib/work-assistant/durable-execution-coordinator.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const now = "2026-12-29T10:04:00Z";
const digest = "a".repeat(64);
const identity = { version: 1, issuer: "https://auth.example.test", audience: "a1-api", subjectId: "user-1", tenantId: "tenant-a", sessionId: "session-1", tokenId: "token-1", issuedAt: "2026-12-29T09:00:00Z", authenticatedAt: "2026-12-29T09:00:00Z", expiresAt: "2026-12-29T11:00:00Z" };
const membership = { version: 1, membershipId: "membership-1", actorId: "user-1", tenantId: "tenant-a", status: "active", role: "owner", validFrom: "2026-12-01T00:00:00Z", validUntil: "2027-01-01T00:00:00Z" };
const capability = { id: "notes.read", name: "Read note", description: "Read a note", intents: ["recordkeeping"], effect: "read_only", approval: "none", enabled: true };
const resource = { type: "note", id: "note-1" };
const permissionRequest = { version: 1, requestId: "req-1", actorId: "user-1", tenantId: "tenant-a", taskId: "read-note", capabilityId: "notes.read", effect: "read_only", approvalLevel: "none", resource, payloadDigest: digest, createdAt: "2026-12-29T10:00:00Z", expiresAt: "2026-12-29T10:10:00Z" };
function auth(overrides = {}) {
  return { version: 1, identity, membership, requestedScope: { version: 1, actorId: "user-1", tenantId: "tenant-a", sessionId: "session-1", resourceType: "note", resourceId: "note-1" }, capabilityCatalog: { version: 1, capabilities: [capability] }, action: { taskId: "read-note", capabilityId: "notes.read", effect: "read_only", resource, payloadDigest: digest }, permissionRequest, approvalRecord: null, now, ...overrides };
}
function runningRecord() {
  let record = createTaskExecution({ version: 1, executionId: "eval-exec-1", actorId: "user-1", tenantId: "tenant-a", taskId: "read-note", capabilityId: "notes.read", effect: "read_only", resource, payloadDigest: digest, idempotencyKey: "tenant-a:eval-exec-1", now: "2026-12-29T10:00:00Z" });
  record = transitionTaskExecution(record, { action: "claim", expectedRevision: 1, now: "2026-12-29T10:01:00Z", workerId: "worker-1", leaseExpiresAt: "2026-12-29T10:10:00Z" });
  return transitionTaskExecution(record, { action: "start", expectedRevision: 2, now: "2026-12-29T10:02:00Z", workerId: "worker-1" });
}
function fixture(overrides = {}) {
  const record = runningRecord();
  const taskExecutionAdapter = { version: 1, async transitionExecution(request) {
    const next = transitionTaskExecution(request.record, request.command);
    return { version: 1, status: "applied", executionId: request.executionId, actorId: request.actorId, tenantId: request.tenantId, expectedRevision: request.expectedRevision, operationId: request.operationId, payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey, record: next };
  }};
  const dispatcher = { version: 1, async dispatch(request) {
    return { version: 1, status: "accepted", executionId: request.executionId, idempotencyKey: request.idempotencyKey, dispatchId: "eval-dispatch-1" };
  }};
  return { version: 1, authorizationInput: auth(), executionRecord: record, executionExpectedRevision: record.revision, workerId: "worker-1", leaseExpiresAt: "2026-12-29T10:12:00Z", now, taskExecutionAdapter, dispatcher, ...overrides };
}

test("evaluation: valid execution persists heartbeat before one dispatch", async () => {
  const input = fixture();
  const order = [];
  const persist = input.taskExecutionAdapter.transitionExecution;
  const dispatch = input.dispatcher.dispatch;
  input.taskExecutionAdapter.transitionExecution = async (request) => { order.push("heartbeat"); return persist(request); };
  input.dispatcher.dispatch = async (request) => { order.push("dispatch"); return dispatch(request); };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.status, "dispatched");
  assert.deepEqual(order, ["heartbeat", "dispatch"]);
  assert.equal(result.executionPersistence.record.revision, input.executionRecord.revision + 1);
  assert.equal(result.dispatch.executionId, input.executionRecord.executionId);
});

test("evaluation: denied tenant membership produces zero writes and zero dispatches", async () => {
  const input = fixture({ authorizationInput: auth({ membership: { ...membership, status: "suspended" } }) });
  let writes = 0, dispatches = 0;
  input.taskExecutionAdapter.transitionExecution = async () => { writes++; };
  input.dispatcher.dispatch = async () => { dispatches++; };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.status, "blocked");
  assert.equal(result.stage, "authorization");
  assert.equal(writes, 0);
  assert.equal(dispatches, 0);
});

test("evaluation: tenant/resource substitution is blocked before heartbeat", async () => {
  const input = fixture({ executionRecord: { ...runningRecord(), tenantId: "tenant-b" } });
  let writes = 0;
  input.taskExecutionAdapter.transitionExecution = async () => { writes++; };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.status, "blocked");
  assert.equal(result.reason, "execution_authorization_mismatch");
  assert.equal(writes, 0);

  const resourceInput = fixture({ executionRecord: { ...runningRecord(), resource: { type: "note", id: "note-other" } } });
  let resourceWrites = 0;
  resourceInput.taskExecutionAdapter.transitionExecution = async () => { resourceWrites++; };
  const resourceResult = await coordinateDurableExecution(resourceInput);
  assert.equal(resourceResult.status, "blocked");
  assert.equal(resourceResult.reason, "execution_authorization_mismatch");
  assert.equal(resourceWrites, 0);
});

test("evaluation: revision conflict never reaches dispatcher", async () => {
  const input = fixture();
  let dispatches = 0;
  input.taskExecutionAdapter.transitionExecution = async (request) => ({ version: 1, status: "revision_conflict", executionId: request.executionId, actorId: request.actorId, tenantId: request.tenantId, expectedRevision: request.expectedRevision, operationId: request.operationId, payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey, record: { ...request.record, revision: request.expectedRevision + 1 } });
  input.dispatcher.dispatch = async () => { dispatches++; };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.status, "blocked");
  assert.equal(result.stage, "execution_persistence");
  assert.equal(result.reason, "revision_conflict");
  assert.equal(dispatches, 0);
});

test("evaluation: ambiguous heartbeat error retains operation and payload reconciliation keys", async () => {
  const input = fixture();
  input.taskExecutionAdapter.transitionExecution = async () => { throw new Error("persistence outcome unknown"); };
  await assert.rejects(() => coordinateDurableExecution(input), (error) => {
    assert.equal(error.stage, "execution_persistence");
    assert.equal(error.executionId, input.executionRecord.executionId);
    assert.equal(error.operationId, input.executionRecord.executionId + ":dispatch-lease:" + (input.executionRecord.revision + 1));
    assert.equal(error.payloadDigest, digest);
    assert.equal(error.idempotencyKey, input.executionRecord.idempotencyKey);
    assert.equal(error.expectedRevision, input.executionRecord.revision);
    return true;
  });
});

test("evaluation: ambiguous dispatcher error retains persisted checkpoint and stable idempotency", async () => {
  const input = fixture();
  input.dispatcher.dispatch = async () => { throw new Error("external dispatch outcome unknown"); };
  await assert.rejects(() => coordinateDurableExecution(input), (error) => {
    assert.match(error.message, /outcome unknown/);
    assert.equal(error.executionPersistence.record.revision, input.executionRecord.revision + 1);
    assert.equal(error.executionId, input.executionRecord.executionId);
    assert.equal(error.idempotencyKey, input.executionRecord.idempotencyKey);
    return true;
  });
});

test("evaluation: expired lease, mismatched time and stale revision fail closed", async () => {
  const expired = fixture({ leaseExpiresAt: "2026-12-29T10:03:00Z" });
  await assert.rejects(() => coordinateDurableExecution(expired), /must be after now/);
  const wrongTime = fixture({ authorizationInput: auth({ now: "2026-12-29T10:03:00Z" }) });
  await assert.rejects(() => coordinateDurableExecution(wrongTime), /authorization time must match/);
  const stale = fixture({ executionExpectedRevision: 99 });
  await assert.rejects(() => coordinateDurableExecution(stale), /must match executionRecord.revision/);
});

test("evaluation: malformed accessor input is rejected without invoking getter", async () => {
  const input = fixture();
  let invoked = false;
  Object.defineProperty(input, "unexpected", { enumerable: true, get() { invoked = true; throw new Error("getter executed"); } });
  await assert.rejects(() => coordinateDurableExecution(input), /unsupported field or accessor/);
  assert.equal(invoked, false);
});

test("evaluation: approval-required authorization blocks without durable approval adapter", async () => {
  const input = fixture();
  const approvalCapability = { ...capability, effect: "external_action", approval: "user_confirmation" };
  const approvalAction = { taskId: "send-note", capabilityId: "notes.read", effect: "external_action", resource, payloadDigest: digest };
  const approvalRequest = { ...permissionRequest, taskId: "send-note", effect: "external_action", approvalLevel: "user_confirmation" };
  input.authorizationInput = auth({ capabilityCatalog: { version: 1, capabilities: [approvalCapability] }, action: approvalAction, permissionRequest: approvalRequest,
    approvalRecord: { version: 1, approvalId: "approval-1", requestId: "req-1", actorId: "user-1", tenantId: "tenant-a", taskId: "send-note", capabilityId: "notes.read", effect: "external_action", approvalLevel: "user_confirmation", resource, payloadDigest: digest, decision: "approved", approverId: "user-2", decidedAt: "2026-12-29T10:01:00Z", expiresAt: "2026-12-29T10:09:00Z" } });
  let writes = 0, dispatches = 0;
  input.taskExecutionAdapter.transitionExecution = async () => { writes++; };
  input.dispatcher.dispatch = async () => { dispatches++; };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.status, "blocked");
  assert.equal(result.stage, "approval_persistence");
  assert.equal(result.reason, "durable_approval_adapter_required");
  assert.equal(writes, 0);
  assert.equal(dispatches, 0);
});
