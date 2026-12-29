# Task Execution Persistence Port

## Purpose

This provider-neutral port composes the deterministic task-execution lifecycle contract with a future durable store. It validates one transition and its adapter result; it does not implement a database, worker runtime, or external effect.

## Adapter contract

An adapter exposes an own data property `version: 1` and a `transitionExecution(request)` method. The method receives one frozen request containing:

- immutable execution identity: execution, actor, tenant, payload digest, idempotency key;
- the complete validated pre-transition record;
- expected revision and a stable caller-supplied operation ID;
- the exact lifecycle command.

The adapter returns a version-1 envelope with status `applied`, `duplicate`, `revision_conflict`, or `not_found`, echoes every request binding, and includes the current or resulting record (null only for `not_found`).

## Validation and behavior

- The pure lifecycle transition is evaluated before adapter invocation. Invalid state changes never reach persistence.
- Exactly one adapter call is made. No automatic retry is attempted.
- `applied` and `duplicate` are accepted only when the returned record exactly matches the deterministic expected transition.
- `revision_conflict` is not success; it must return a newer record for the same execution, actor, and tenant.
- `not_found` must return a null record.
- Ambiguous adapter failures propagate. Reconcile using the same operation ID and payload digest; do not mint a new operation ID after an uncertain commit.

## Mandatory production adapter guarantees

The adapter must enforce, atomically and server-side:

1. Authenticated actor and tenant scope from trusted identity, not caller-supplied request fields.
2. Exact execution identity and immutable payload digest/idempotency key.
3. Compare-and-swap on expected revision in the same transaction as the state update.
4. Tenant-scoped unique operation idempotency; a repeated operation ID with a different command or digest must be rejected.
5. Worker lease ownership and expiry using trusted database time, including atomic claim/reclaim.
6. Durable transition audit records and least-privilege database access/RLS or equivalent tenant predicates.
7. Safe reconciliation of ambiguous outcomes and bounded retry/dead-letter handling.

This port does not prove any of those guarantees. It performs no SQL, schema migration, RLS change, live database write, authentication, authorization, or task execution. A concrete Neon adapter must be designed and reviewed separately before any database changes are applied.
