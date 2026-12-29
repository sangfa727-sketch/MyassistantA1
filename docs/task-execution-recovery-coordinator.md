# Durable Task Execution Recovery Coordinator

## Purpose
Compose the read-only task execution recovery assessment with the existing tenant-scoped atomic task-execution persistence port. The coordinator persists one deterministic expired-lease lifecycle transition only when trusted effect evidence is `not_started` or `not_accepted`.

## Flow
1. Validate the coordinator input and evaluate the persisted execution snapshot.
2. Return without a write for queued, retry-wait, active-lease, terminal, or reconciliation-required decisions.
3. For `reclaim_expired_lease`, require a durable task-execution persistence adapter.
4. Persist the exact assessment command with expected revision and stable operation ID `{executionId}:recovery:{revision}`.
5. Treat `applied` and same-operation `duplicate` as recovered. Surface revision conflict and not-found results without retry.
6. If the adapter throws or returns invalid data, propagate a reconciliation error carrying execution, actor, tenant, revision, operation ID, payload digest, and idempotency key.

## Safety boundaries
- `observedEffectStatus` must be produced by a trusted dispatcher/reconciliation source; never infer it from an LLM, user free text, or timeout.
- Unknown, accepted, and completed external outcomes never produce a retry/reclaim write.
- The coordinator does not dispatch tasks, call external business tools, mint a new execution ID, or change the idempotency key.
- The persistence adapter must atomically enforce actor/tenant predicates, compare-and-swap revision, operation idempotency, and durable audit.
- Ambiguous persistence outcomes are not retried. Reconcile with the same operation ID and payload digest.
- This is a provider-neutral in-process orchestration contract, not a live database adapter or worker supervisor.

No schema, migration, RLS, production data, or external service is changed.
