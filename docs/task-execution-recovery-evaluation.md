# Task Execution Recovery Assessment Evaluation

Suite ID: `work-assistant.task-execution-recovery@1.0.0`

This deterministic suite measures the read-only recovery assessment contract. It does not persist state, claim workers, dispatch tasks, schedule retries, mutate user data, or contact external services.

## Cases

1. Queued work is claimable and the source snapshot remains unchanged.
2. Retry-wait work remains blocked until its due time.
3. Ambiguous external effects in queued and retry-wait states require reconciliation.
4. Active claimed/running leases are not reclaimed.
5. Expired leases with trusted `not_started` or `not_accepted` evidence propose the existing deterministic lifecycle transition.
6. Both claimed and running lease recovery proposals match the task execution transition contract.
7. Unknown, accepted, and completed external outcomes never produce a retry/reclaim command.
8. Exhausted attempts become terminal failure without scheduling another retry.
9. Terminal records are never rescheduled.
10. Invalid retry windows, timestamps, persisted snapshots, and accessor-bearing inputs fail closed.
11. Repeated assessment is deterministic and bound to execution, actor, tenant, revision, and observation time.

## Measurement boundaries

The suite validates in-process contract behavior using deterministic fixtures. It does not authenticate the reconciliation evidence source, prove database CAS/tenant isolation, test a live worker supervisor, guarantee external idempotency, or prove exactly-once effects. Production readiness still requires provider-backed recovery tests and fault injection around persistence, dispatch, and reconciliation. No schema, migration, RLS, production data, or external service is changed.
