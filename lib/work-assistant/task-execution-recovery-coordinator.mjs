import { assessTaskExecutionRecovery } from "./task-execution-recovery-assessment.mjs";
import { transitionTaskExecutionDurably } from "./task-execution-persistence-port.mjs";

const INPUT_KEYS = ["version", "record", "now", "observedEffectStatus", "retryAt", "persistenceAdapter"];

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

/**
 * Assess and, only when safe, durably persist one expired-lease recovery transition.
 * This coordinator never dispatches or retries external work.
 */
export async function coordinateTaskExecutionRecovery(input) {
  plain(input, INPUT_KEYS, "task execution recovery coordinator input");
  if (input.version !== 1) throw new TypeError("version must be 1");

  const assessment = assessTaskExecutionRecovery({
    version: 1,
    record: input.record,
    now: input.now,
    observedEffectStatus: input.observedEffectStatus,
    ...(input.retryAt === undefined ? {} : { retryAt: input.retryAt })
  });

  const base = {
    version: 1,
    executionId: assessment.executionId,
    actorId: assessment.actorId,
    tenantId: assessment.tenantId,
    expectedRevision: assessment.expectedRevision,
    assessment
  };
  if (assessment.decision !== "reclaim_expired_lease") {
    return { ...base, status: "not_required", persistence: null };
  }
  if (!input.persistenceAdapter) {
    return { ...base, status: "blocked", reason: "task_execution_persistence_adapter_required", persistence: null };
  }

  const operationId = assessment.executionId + ":recovery:" + assessment.expectedRevision;
  try {
    const persistence = await transitionTaskExecutionDurably(input.persistenceAdapter, {
      version: 1,
      record: input.record,
      expectedRevision: assessment.expectedRevision,
      operationId,
      command: assessment.command
    });
    const status = persistence.status === "applied" || persistence.status === "duplicate"
      ? "recovered"
      : persistence.status;
    return { ...base, status, operationId, persistence };
  } catch (cause) {
    const error = new Error("Task execution recovery persistence failed; reconcile using the same operationId");
    error.name = "TaskExecutionRecoveryPersistenceError";
    error.cause = cause;
    error.recovery = Object.freeze({
      executionId: assessment.executionId,
      actorId: assessment.actorId,
      tenantId: assessment.tenantId,
      expectedRevision: assessment.expectedRevision,
      operationId,
      payloadDigest: input.record.payloadDigest,
      idempotencyKey: input.record.idempotencyKey
    });
    throw error;
  }
}
