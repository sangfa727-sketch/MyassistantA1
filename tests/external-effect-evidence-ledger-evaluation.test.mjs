import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendAuthenticatedExternalEffectEvidence } from "../lib/work-assistant/external-effect-evidence-ledger-port.mjs";

const now = "2026-12-30T11:00:00Z";
const baseObservation = {
  version: 1, executionId: "eval-exec-1", actorId: "eval-actor-1", tenantId: "eval-tenant-1",
  operationId: "provider-op-1", payloadDigest: "a".repeat(64),
  idempotencyKey: "eval-tenant-1:eval-exec-1", status: "not_started",
  sourceId: "provider-eval", evidenceId: "evidence-eval-1",
  observedAt: "2026-12-30T10:59:00Z", checkedAt: "2026-12-30T10:59:30Z"
};
const authentication = {
  algorithm: "Ed25519", sourceId: "provider-eval", keyId: "provider-key-eval",
  payloadSha256: "b".repeat(64), verifiedAt: now
};
function command(overrides = {}) {
  const observation = { ...baseObservation, ...(overrides.observation || {}) };
  const expected = {
    executionId: observation.executionId, actorId: observation.actorId, tenantId: observation.tenantId,
    operationId: observation.operationId, payloadDigest: observation.payloadDigest,
    idempotencyKey: observation.idempotencyKey
  };
  return { version: 1, observation, authentication: { ...authentication, ...(overrides.authentication || {}) },
    expected, now, ...(overrides.extra || {}) };
}
function acknowledgement(request, status = "appended", record = request) {
  return { version: 1, status, evidenceKey: request.evidenceKey, tenantId: request.tenantId,
    executionId: request.executionId, operationId: request.operationId,
    evidenceId: request.evidenceId, record };
}
function evidenceKey(request) {
  const identity = JSON.stringify([request.tenantId, request.executionId, request.operationId,
    request.sourceId, request.evidenceId]);
  return createHash("sha256").update(identity, "utf8").digest("hex");
}
function inMemoryLedger() {
  const records = new Map();
  let calls = 0;
  return {
    version: 1,
    get calls() { return calls; },
    get size() { return records.size; },
    async appendExternalEffectEvidence(request) {
      calls += 1;
      const prior = records.get(request.evidenceKey);
      if (prior) {
        const same = JSON.stringify(prior) === JSON.stringify(request);
        return acknowledgement(request, same ? "duplicate" : "replay_rejected", same ? prior : null);
      }
      records.set(request.evidenceKey, request);
      return acknowledgement(request);
    }
  };
}

test("evaluation fixture derives the documented stable SHA-256 evidence identity", async () => {
  const adapter = { version: 1, async appendExternalEffectEvidence(request) {
    assert.equal(request.evidenceKey, evidenceKey(request));
    return acknowledgement(request);
  }};
  const result = await appendAuthenticatedExternalEffectEvidence(adapter, command());
  assert.equal(result.status, "appended");
  assert.match(result.evidenceKey, /^[a-f0-9]{64}$/u);
});

test("same exact evidence identity is acknowledged as duplicate without creating a second record", async () => {
  const ledger = inMemoryLedger();
  const first = await appendAuthenticatedExternalEffectEvidence(ledger, command());
  const second = await appendAuthenticatedExternalEffectEvidence(ledger, command());
  assert.equal(first.status, "appended");
  assert.equal(second.status, "duplicate");
  assert.equal(first.evidenceKey, second.evidenceKey);
  assert.equal(ledger.size, 1);
  assert.equal(ledger.calls, 2);
});

test("tenant, execution, operation, source, and evidence identity dimensions isolate records", async () => {
  const ledger = inMemoryLedger();
  const variants = [
    command(),
    command({ observation: { tenantId: "eval-tenant-2", idempotencyKey: "eval-tenant-2:eval-exec-1" } }),
    command({ observation: { executionId: "eval-exec-2", idempotencyKey: "eval-tenant-1:eval-exec-2" } }),
    command({ observation: { operationId: "provider-op-2" } }),
    command({ observation: { sourceId: "provider-eval-2" }, authentication: { sourceId: "provider-eval-2" } }),
    command({ observation: { evidenceId: "evidence-eval-2" } })
  ];
  const results = [];
  for (const item of variants) results.push(await appendAuthenticatedExternalEffectEvidence(ledger, item));
  assert.equal(new Set(results.map(result => result.evidenceKey)).size, variants.length);
  assert.equal(ledger.size, variants.length);
});

test("adapter receives an immutable request with exact actor, tenant, execution, operation and payload bindings", async () => {
  let calls = 0;
  const adapter = { version: 1, async appendExternalEffectEvidence(request) {
    calls += 1;
    assert.equal(Object.isFrozen(request), true);
    assert.equal(Object.isFrozen(request.authentication), true);
    for (const key of ["actorId", "tenantId", "executionId", "operationId", "payloadDigest", "idempotencyKey"]) {
      assert.equal(request[key], baseObservation[key]);
    }
    return acknowledgement(request);
  }};
  const result = await appendAuthenticatedExternalEffectEvidence(adapter, command());
  assert.equal(result.status, "appended");
  assert.equal(calls, 1);
});

test("replay rejection and binding conflict are returned as explicit non-success outcomes", async () => {
  for (const status of ["replay_rejected", "binding_conflict"]) {
    const adapter = { version: 1, async appendExternalEffectEvidence(request) {
      return acknowledgement(request, status, null);
    }};
    const result = await appendAuthenticatedExternalEffectEvidence(adapter, command());
    assert.equal(result.status, status);
    assert.equal(result.record, null);
  }
});

test("wrong-tenant, wrong-operation and tampered authentication acknowledgements fail closed", async () => {
  const mutations = [
    request => ({ ...acknowledgement(request), tenantId: "other-tenant" }),
    request => ({ ...acknowledgement(request), operationId: "other-operation" }),
    request => {
      const record = { ...request, authentication: { ...request.authentication, keyId: "other-key" } };
      return acknowledgement(request, "appended", record);
    }
  ];
  for (const mutate of mutations) {
    const adapter = { version: 1, async appendExternalEffectEvidence(request) { return mutate(request); } };
    await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()));
  }
});

test("ambiguous adapter errors are not retried and preserve the single-call boundary", async () => {
  let calls = 0;
  const adapter = { version: 1, async appendExternalEffectEvidence() {
    calls += 1;
    throw new Error("simulated uncertain commit");
  }};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command()), /uncertain commit/u);
  assert.equal(calls, 1);
});

test("invalid or stale evidence is rejected before adapter invocation", async () => {
  let calls = 0;
  const adapter = { version: 1, async appendExternalEffectEvidence(request) {
    calls += 1;
    return acknowledgement(request);
  }};
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command({
    observation: { observedAt: "2026-12-30T10:00:00Z", checkedAt: "2026-12-30T10:00:00Z" }
  })));
  await assert.rejects(appendAuthenticatedExternalEffectEvidence(adapter, command({
    authentication: { verifiedAt: "2026-12-30T10:59:00Z" }
  })));
  assert.equal(calls, 0);
});
