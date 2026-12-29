import test from "node:test";
import assert from "node:assert/strict";
import { coordinateDurableExecution } from "../lib/work-assistant/durable-execution-coordinator.mjs";
import { createTaskExecution, transitionTaskExecution } from "../lib/work-assistant/task-execution-contract.mjs";

const now = "2026-12-29T10:04:00Z";
const digest = "a".repeat(64);
const identity = { version: 1, issuer: "https://auth.example.test", audience: "a1-api", subjectId: "user-1", tenantId: "tenant-a", sessionId: "session-1", tokenId: "token-1", issuedAt: "2026-12-29T09:00:00Z", authenticatedAt: "2026-12-29T09:00:00Z", expiresAt: "2026-12-29T11:00:00Z" };
const membership = { version: 1, membershipId: "membership-1", actorId: "user-1", tenantId: "tenant-a", status: "active", role: "owner", validFrom: "2026-12-01T00:00:00Z", validUntil: "2027-01-01T00:00:00Z" };
const capability = { id: "notes.read", name: "Read note", description: "Read a note", intents: ["recordkeeping"], effect: "read_only", approval: "none", enabled: true };
const action = { taskId: "read-note", capabilityId: "notes.read", effect: "read_only", resource: { type: "note", id: "note-1" }, payloadDigest: digest };
const permissionRequest = { version: 1, requestId: "req-1", actorId: "user-1", tenantId: "tenant-a", taskId: "read-note", capabilityId: "notes.read", effect: "read_only", approvalLevel: "none", resource: { type: "note", id: "note-1" }, payloadDigest: digest, createdAt: "2026-12-29T10:00:00Z", expiresAt: "2026-12-29T10:10:00Z" };
const auth = (overrides = {}) => ({ version: 1, identity, membership, requestedScope: { version: 1, actorId: "user-1", tenantId: "tenant-a", sessionId: "session-1", resourceType: "note", resourceId: "note-1" }, capabilityCatalog: { version: 1, capabilities: [capability] }, action, permissionRequest, approvalRecord: null, now, ...overrides });
function runningRecord() {
  let record = createTaskExecution({ version: 1, executionId: "exec-1", actorId: "user-1", tenantId: "tenant-a", taskId: "read-note", capabilityId: "notes.read", effect: "read_only", resource: action.resource, payloadDigest: digest, idempotencyKey: "tenant-a:exec-1", now: "2026-12-29T10:00:00Z" });
  record = transitionTaskExecution(record, { action: "claim", expectedRevision: 1, now: "2026-12-29T10:01:00Z", workerId: "worker-1", leaseExpiresAt: "2026-12-29T10:10:00Z" });
  return transitionTaskExecution(record, { action: "start", expectedRevision: 2, now: "2026-12-29T10:02:00Z", workerId: "worker-1" });
}
function makeInput(overrides = {}) {
  const record = runningRecord();
  return { version: 1, authorizationInput: auth(), executionRecord: record, executionExpectedRevision: record.revision,
    workerId: "worker-1", leaseExpiresAt: "2026-12-29T10:12:00Z", now,
    taskExecutionAdapter: { version: 1, async transitionExecution(request) {
      const next = transitionTaskExecution(request.record, request.command);
      return { version: 1, status: "applied", executionId: request.executionId, actorId: request.actorId, tenantId: request.tenantId, expectedRevision: request.expectedRevision, operationId: request.operationId, payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey, record: next };
    }},
    dispatcher: { version: 1, async dispatch(request) { return { version: 1, status: "accepted", executionId: request.executionId, idempotencyKey: request.idempotencyKey, dispatchId: "dispatch-1" }; }},
    ...overrides };
}

test("authorizes, persists lease heartbeat, then dispatches one bound request", async () => {
  const input = makeInput();
  const order = [];
  const originalTransition = input.taskExecutionAdapter.transitionExecution;
  input.taskExecutionAdapter.transitionExecution = async (request) => { order.push("persist"); return originalTransition(request); };
  const originalDispatch = input.dispatcher.dispatch;
  input.dispatcher.dispatch = async (request) => { order.push("dispatch"); return originalDispatch(request); };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.status, "dispatched");
  assert.deepEqual(order, ["persist", "dispatch"]);
  assert.equal(result.executionPersistence.record.revision, input.executionRecord.revision + 1);
  assert.equal(result.dispatch.executionId, "exec-1");
});

test("authorization denial performs no persistence or dispatch", async () => {
  let persisted = 0;
  let dispatched = 0;
  const input = makeInput({ authorizationInput: auth({ membership: { ...membership, status: "suspended" } }) });
  input.taskExecutionAdapter.transitionExecution = async () => { persisted++; };
  input.dispatcher.dispatch = async () => { dispatched++; };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.status, "blocked");
  assert.equal(result.stage, "authorization");
  assert.equal(persisted, 0);
  assert.equal(dispatched, 0);
});

test("CAS conflict blocks dispatch", async () => {
  let dispatched = 0;
  const input = makeInput();
  input.taskExecutionAdapter.transitionExecution = async (request) => ({ version: 1, status: "revision_conflict", executionId: request.executionId, actorId: request.actorId, tenantId: request.tenantId, expectedRevision: request.expectedRevision, operationId: request.operationId, payloadDigest: request.payloadDigest, idempotencyKey: request.idempotencyKey, record: { ...request.record, revision: request.expectedRevision + 1 } });
  input.dispatcher.dispatch = async () => { dispatched++; };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.reason, "revision_conflict");
  assert.equal(dispatched, 0);
});

test("execution/auth binding mismatch blocks before persistence", async () => {
  let persisted = 0;
  const input = makeInput({ executionRecord: { ...runningRecord(), tenantId: "tenant-b" } });
  input.taskExecutionAdapter.transitionExecution = async () => { persisted++; };
  const result = await coordinateDurableExecution(input);
  assert.equal(result.reason, "execution_authorization_mismatch");
  assert.equal(persisted, 0);
});

test("ambiguous dispatch error carries persistence evidence and stable identity", async () => {
  const input = makeInput();
  input.dispatcher.dispatch = async () => { throw new Error("dispatch outcome unknown"); };
  await assert.rejects(() => coordinateDurableExecution(input), (error) => {
    assert.match(error.message, /outcome unknown/);
    assert.equal(error.executionPersistence.record.revision, input.executionRecord.revision + 1);
    assert.equal(error.executionId, "exec-1");
    assert.equal(error.idempotencyKey, "tenant-a:exec-1");
    return true;
  });
});

test("rejects stale expected revision and accessor-bearing input without invoking persistence", async () => {
  let persisted = 0;
  const input = makeInput({ executionExpectedRevision: 99 });
  input.taskExecutionAdapter.transitionExecution = async () => { persisted++; };
  await assert.rejects(() => coordinateDurableExecution(input), /must match/);
  const hostile = makeInput();
  Object.defineProperty(hostile, "bypass", { enumerable: true, get() { throw new Error("getter invoked"); } });
  await assert.rejects(() => coordinateDurableExecution(hostile), /unsupported field or accessor/);
  assert.equal(persisted, 0);
});

test("ambiguous heartbeat persistence error exposes stable reconciliation identity", async () => {
  const input = makeInput();
  input.taskExecutionAdapter.transitionExecution = async () => { throw new Error("write outcome unknown"); };
  await assert.rejects(() => coordinateDurableExecution(input), (error) => {
    assert.match(error.message, /write outcome unknown/);
    assert.equal(error.stage, "execution_persistence");
    assert.equal(error.executionId, "exec-1");
    assert.equal(error.operationId, "exec-1:dispatch-lease:4");
    assert.equal(error.payloadDigest, digest);
    assert.equal(error.idempotencyKey, "tenant-a:exec-1");
    assert.equal(error.expectedRevision, input.executionRecord.revision);
    return true;
  });
});
