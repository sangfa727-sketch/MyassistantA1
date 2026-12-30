import { coordinateTaskExecutionRecovery } from "./task-execution-recovery-coordinator.mjs";
import { validateExternalEffectObservation } from "./external-effect-reconciliation-contract.mjs";

const INPUT_KEYS = ["version", "record", "now", "externalOperationId", "observation", "retryAt", "persistenceAdapter"];

/**
 * Validate trusted external-effect evidence against the exact dispatch operation before
 * allowing the recovery coordinator to consider a lease-reclaim transition.
 * externalOperationId is distinct from the coordinator's internal persistence operationId.
 */
export async function coordinateTaskExecutionRecoveryWithEvidence(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("task execution evidence recovery input must be a plain object");
  }
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("task execution evidence recovery input must be a plain object");
  }
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(input, key) : null;
    if (!descriptor || !INPUT_KEYS.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError("task execution evidence recovery input contains an unsupported field or accessor");
    }
  }
  if (input.version !== 1) throw new TypeError("version must be 1");
  const record = input.record;
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("record must be a task execution object");
  }

  const evidence = validateExternalEffectObservation(input.observation, {
    executionId: record.executionId,
    actorId: record.actorId,
    tenantId: record.tenantId,
    operationId: input.externalOperationId,
    payloadDigest: record.payloadDigest,
    idempotencyKey: record.idempotencyKey,
    now: input.now
  });

  const recovery = await coordinateTaskExecutionRecovery({
    version: 1,
    record,
    now: input.now,
    observedEffectStatus: evidence.status,
    ...(input.retryAt === undefined ? {} : { retryAt: input.retryAt }),
    ...(input.persistenceAdapter === undefined ? {} : { persistenceAdapter: input.persistenceAdapter })
  });

  return Object.freeze({ version: 1, evidence, recovery });
}
