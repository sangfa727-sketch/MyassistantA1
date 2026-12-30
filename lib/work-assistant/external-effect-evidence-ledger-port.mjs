import { createHash } from "node:crypto";
import { validateExternalEffectObservation } from "./external-effect-reconciliation-contract.mjs";

const INPUT_KEYS = ["version", "observation", "authentication", "expected", "now"];
const AUTH_KEYS = ["algorithm", "sourceId", "keyId", "payloadSha256", "verifiedAt"];
const ADAPTER_KEYS = ["version", "appendExternalEffectEvidence"];
const REQUEST_KEYS = ["version", "evidenceKey", "tenantId", "executionId", "actorId", "operationId", "idempotencyKey", "payloadDigest", "evidenceId", "sourceId", "status", "observedAt", "checkedAt", "authentication", "observation"];
const RESULT_KEYS = ["version", "status", "evidenceKey", "tenantId", "executionId", "operationId", "evidenceId", "record"];
const STATUSES = new Set(["appended", "duplicate", "replay_rejected", "binding_conflict"]);

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}
function methodOf(adapter) {
  let current = adapter;
  while (current !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(current, "appendExternalEffectEvidence");
    if (descriptor) {
      if (!("value" in descriptor)) throw new TypeError("adapter.appendExternalEffectEvidence must not be an accessor");
      if (typeof descriptor.value !== "function") throw new TypeError("adapter.appendExternalEffectEvidence must be a function");
      return descriptor.value;
    }
    current = Object.getPrototypeOf(current);
  }
  throw new TypeError("adapter.appendExternalEffectEvidence is required");
}
function digest(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function normalize(input) {
  plain(input, INPUT_KEYS, "external effect evidence append command");
  if (input.version !== 1) throw new TypeError("version must be 1");
  plain(input.expected, ["executionId", "actorId", "tenantId", "operationId", "payloadDigest", "idempotencyKey"], "expected operation");
  plain(input.authentication, AUTH_KEYS, "authentication provenance");
  const auth = input.authentication;
  if (auth.algorithm !== "Ed25519" || typeof auth.sourceId !== "string" || !auth.sourceId.trim() ||
      auth.sourceId.length > 120 || typeof auth.keyId !== "string" || !auth.keyId.trim() || auth.keyId.length > 120 ||
      typeof auth.payloadSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(auth.payloadSha256) ||
      auth.verifiedAt !== input.now) {
    throw new TypeError("authentication provenance is invalid or not bound to trusted verification time");
  }
  const observation = validateExternalEffectObservation(input.observation, {
    ...input.expected, now: input.now
  });
  if (observation.sourceId !== auth.sourceId) throw new TypeError("authentication source does not match observation source");
  const authentication = Object.freeze({
    algorithm: "Ed25519", sourceId: auth.sourceId, keyId: auth.keyId,
    payloadSha256: auth.payloadSha256, verifiedAt: auth.verifiedAt
  });
  const evidenceIdentity = JSON.stringify([
    observation.tenantId, observation.executionId, observation.operationId,
    observation.sourceId, observation.evidenceId
  ]);
  const evidenceKey = digest(evidenceIdentity);
  const request = Object.freeze({
    version: 1, evidenceKey, tenantId: observation.tenantId,
    executionId: observation.executionId, actorId: observation.actorId,
    operationId: observation.operationId, idempotencyKey: observation.idempotencyKey,
    payloadDigest: observation.payloadDigest, evidenceId: observation.evidenceId,
    sourceId: observation.sourceId, status: observation.status,
    observedAt: observation.observedAt, checkedAt: observation.checkedAt,
    authentication,
    observation
  });
  return request;
}
function validateResult(request, input) {
  plain(input, RESULT_KEYS, "external effect evidence append result");
  if (input.version !== 1 || !STATUSES.has(input.status)) throw new TypeError("append result version or status is invalid");
  for (const key of ["evidenceKey", "tenantId", "executionId", "operationId", "evidenceId"]) {
    if (input[key] !== request[key]) throw new TypeError("append result binding does not match request");
  }
  if (input.status === "replay_rejected" || input.status === "binding_conflict") {
    if (input.record !== null) throw new TypeError("rejected append result must not include a record");
    return Object.freeze({ version: 1, status: input.status, evidenceKey: input.evidenceKey,
      tenantId: input.tenantId, executionId: input.executionId, operationId: input.operationId,
      evidenceId: input.evidenceId, record: null });
  }
  plain(input.record, REQUEST_KEYS, "persisted external effect evidence record");
  for (const key of REQUEST_KEYS) {
    if (key === "authentication" || key === "observation") continue;
    if (input.record[key] !== request[key]) throw new TypeError("persisted evidence record does not match append request");
  }
  plain(input.record.observation, ["version", "executionId", "actorId", "tenantId", "operationId", "payloadDigest", "idempotencyKey", "status", "sourceId", "evidenceId", "providerOperationId", "observedAt", "checkedAt", "maxAgeMs"], "persisted external effect observation");
  const persistedObservation = validateExternalEffectObservation(input.record.observation, {
    executionId: request.executionId, actorId: request.actorId, tenantId: request.tenantId,
    operationId: request.operationId, payloadDigest: request.payloadDigest,
    idempotencyKey: request.idempotencyKey, now: request.checkedAt
  });
  for (const key of ["version", "executionId", "actorId", "tenantId", "operationId", "payloadDigest",
    "idempotencyKey", "status", "sourceId", "evidenceId", "providerOperationId", "observedAt", "checkedAt", "maxAgeMs"]) {
    if (persistedObservation[key] !== request.observation[key]) {
      throw new TypeError("persisted observation does not match append request");
    }
  }
  plain(input.record.authentication, AUTH_KEYS, "persisted authentication provenance");
  for (const key of AUTH_KEYS) {
    if (input.record.authentication[key] !== request.authentication[key]) {
      throw new TypeError("persisted authentication provenance does not match append request");
    }
  }
  if (input.status === "appended" && input.record.evidenceKey !== request.evidenceKey) {
    throw new TypeError("appended record evidence key mismatch");
  }
  if (input.status === "duplicate" && input.record.evidenceKey !== request.evidenceKey) {
    throw new TypeError("duplicate record must reference the original evidence key");
  }
  return Object.freeze({ version: 1, status: input.status, evidenceKey: input.evidenceKey,
    tenantId: input.tenantId, executionId: input.executionId, operationId: input.operationId,
    evidenceId: input.evidenceId, record: input.record });
}

/** Validate an append-only evidence ledger adapter without invoking it. */
export function validateExternalEffectEvidenceLedgerAdapter(adapter) {
  if (adapter === null || typeof adapter !== "object" || Array.isArray(adapter)) throw new TypeError("adapter must be an object");
  const version = Object.getOwnPropertyDescriptor(adapter, "version");
  if (!version || !("value" in version) || version.value !== 1) {
    throw new TypeError("adapter.version must be an own data property equal to 1");
  }
  methodOf(adapter);
  return Object.freeze({ version: 1, supportedOperations: Object.freeze(["append_authenticated_external_effect_evidence"]) });
}

/**
 * Append verified external-effect evidence exactly once. The adapter must enforce tenant-scoped
 * uniqueness for evidenceKey and reject conflicting reuse atomically. This port does not retry.
 */
export async function appendAuthenticatedExternalEffectEvidence(adapter, input) {
  validateExternalEffectEvidenceLedgerAdapter(adapter);
  const request = normalize(input);
  const result = await methodOf(adapter).call(adapter, request);
  return validateResult(request, result);
}
