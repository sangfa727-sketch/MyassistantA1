import { coordinateTaskExecutionRecoveryWithEvidence } from "./task-execution-evidence-recovery.mjs";
import { validateTaskExecutionRecord } from "./task-execution-contract.mjs";

const INPUT_KEYS = ["version", "record", "now", "externalOperationId", "evidenceAdapter", "retryAt", "persistenceAdapter"];
const ADAPTER_KEYS = ["version", "observeExternalEffect"];

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}

function validateRequestFields(input) {
  if (typeof input.externalOperationId !== "string" || !input.externalOperationId.trim() || input.externalOperationId.length > 200) {
    throw new TypeError("externalOperationId is invalid");
  }
  if (typeof input.now !== "string" || !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/u.test(input.now) ||
      !Number.isFinite(Date.parse(input.now)) ||
      new Date(Date.parse(input.now)).toISOString().slice(0, 19) + "Z" !== input.now) {
    throw new TypeError("now must be a valid UTC ISO timestamp (seconds precision)");
  }
}

function observationMethod(adapter) {
  let current = adapter;
  while (current !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(current, "observeExternalEffect");
    if (descriptor) {
      if (!("value" in descriptor)) throw new TypeError("evidenceAdapter.observeExternalEffect must not be an accessor");
      if (typeof descriptor.value !== "function") throw new TypeError("evidenceAdapter.observeExternalEffect must be a function");
      return descriptor.value;
    }
    current = Object.getPrototypeOf(current);
  }
  throw new TypeError("evidenceAdapter.observeExternalEffect is required");
}

/** Validate the provider-neutral evidence adapter shape without invoking it. */
export function validateExternalEffectEvidenceAdapter(adapter) {
  if (adapter === null || typeof adapter !== "object" || Array.isArray(adapter)) {
    throw new TypeError("evidenceAdapter must be an object");
  }
  const version = Object.getOwnPropertyDescriptor(adapter, "version");
  if (!version || !("value" in version) || version.value !== 1) {
    throw new TypeError("evidenceAdapter.version must be an own data property equal to 1");
  }
  for (const key of Reflect.ownKeys(adapter)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(adapter, key) : null;
    if (!descriptor || !ADAPTER_KEYS.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError("evidenceAdapter contains an unsupported field or accessor");
    }
  }
  observationMethod(adapter);
  return Object.freeze({ version: 1, supportedOperations: Object.freeze(["observe_external_effect"]) });
}

/**
 * Obtain one fresh external-effect observation from a trusted server-side adapter, then
 * bind it to the exact task execution before allowing recovery. The adapter is invoked once;
 * this port never retries an ambiguous provider read or dispatches external work.
 *
 * Trust boundary: adapter implementations must authenticate and allow-list their provider
 * source. This port validates adapter shape, observation freshness, and operation binding only.
 */
export async function coordinateTaskExecutionRecoveryFromEvidenceAdapter(input) {
  plain(input, INPUT_KEYS, "task execution evidence adapter input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  validateRequestFields(input);
  const record = input.record;
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("record must be a task execution record");
  }
  // The evidence-bound coordinator validates the record before reading its fields.
  const { validateTaskExecutionRecord } = await import("./task-execution-contract.mjs");
  const validatedRecord = validateTaskExecutionRecord(record);
  validateExternalEffectEvidenceAdapter(input.evidenceAdapter);

  const request = Object.freeze({
    version: 1,
    executionId: validatedRecord.executionId,
    actorId: validatedRecord.actorId,
    tenantId: validatedRecord.tenantId,
    operationId: input.externalOperationId,
    payloadDigest: validatedRecord.payloadDigest,
    idempotencyKey: validatedRecord.idempotencyKey,
    now: input.now
  });
  const observation = await observationMethod(input.evidenceAdapter).call(input.evidenceAdapter, request);
  return coordinateTaskExecutionRecoveryWithEvidence({
    version: 1,
    record: validatedRecord,
    now: input.now,
    externalOperationId: input.externalOperationId,
    observation,
    ...(input.retryAt === undefined ? {} : { retryAt: input.retryAt }),
    ...(input.persistenceAdapter === undefined ? {} : { persistenceAdapter: input.persistenceAdapter })
  });
}
