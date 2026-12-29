# Durable Task Execution Recovery Coordinator Evaluation

Suite ID: `work-assistant.task-execution-recovery-coordinator@1.0.0`

This deterministic suite measures the coordinator that composes read-only recovery assessment with the durable task-execution persistence port. It uses an in-memory test adapter only; it does not connect to a database, claim workers, dispatch tasks, or call external services.

## Cases

1. Safe expired-lease recovery persists exactly one deterministic transition with a stable operation ID and unchanged idempotency key.
2. A same-operation duplicate is normalized as recovered without changing operation identity.
3. Unknown, accepted, and completed external outcomes never invoke persistence.
4. Active leases and terminal executions never invoke persistence.
5. Missing persistence adapters block a safe recovery write.
6. Revision conflicts and missing records are surfaced without retry.
7. Ambiguous adapter failures preserve execution, actor, tenant, revision, operation, payload-digest, and idempotency evidence.
8. Invalid adapter acknowledgements fail closed.
9. Accessor-bearing hostile coordinator inputs are rejected without invoking getters.

## Measurement boundaries

The suite validates in-process orchestration behavior with deterministic fixtures. It does not prove a live adapter's atomic tenant predicates, durable operation idempotency, audit persistence, trusted reconciliation evidence, worker supervision, or exactly-once external effects. Provider-backed fault-injection and recovery tests remain required before production use. No schema, migration, RLS, production data, or external service is changed.
