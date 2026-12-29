# Task Execution Recovery Assessment

## Purpose
Provide a deterministic, read-only recovery assessment for durable task execution snapshots. It recommends the next safe action but never writes state, claims a worker, retries work, dispatches, or performs external effects.

## Decisions
- `ready_to_claim`: queued work or retry whose due time has arrived.
- `wait_until_retry`: retry window has not arrived.
- `lease_active`: current worker lease has not expired and no ambiguous external effect is reported.
- `reclaim_expired_lease`: lease expired and a trusted reconciliation result confirms the external effect is `not_started` or `not_accepted`. Returns the exact lifecycle command and deterministic proposed record.
- `reconciliation_required`: external effect is `unknown`, `accepted`, or `completed`; no reclaim or retry command is emitted.
- `terminal`: execution is already succeeded, failed, or cancelled.

## Trust and safety requirements
`observedEffectStatus` is evidence from a trusted dispatcher/reconciliation adapter. It must not be inferred by an LLM, user-supplied free text, or absence of a response. The assessment binds its recommendation to execution ID, actor, tenant, revision, and observation time. Callers must persist any proposed transition through the tenant-scoped atomic task-execution persistence port with CAS and idempotency.

The contract never assumes that a timeout means an external action did not happen. Unknown, accepted, and completed outcomes always require reconciliation. No new execution ID or idempotency key may be minted to retry an ambiguous operation.

## Boundaries
This is a pure in-process decision contract. It does not query a database, authenticate the evidence source, run a scheduler, perform persistence, authorize the caller, or prove external exactly-once behavior. Production requires a trusted reconciliation adapter, durable CAS, tenant predicates, idempotent dispatcher, audit trail, and fault-injection integration tests. No schema, migration, RLS, production data, or external service is changed.
