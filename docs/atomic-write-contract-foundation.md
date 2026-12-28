# Tenant-Scoped Atomic Write Contract Foundation

## Purpose

This foundation defines a deterministic proposal/result contract for persisting versioned work-assistant records with tenant scope and optimistic concurrency. It is an adapter boundary, not a database implementation.

## Write semantics

- `expectedRevision: 0` means create only if the scoped record does not already exist.
- A positive `expectedRevision` means update only if the current scoped record has exactly that revision.
- `nextRecord.revision` must equal `expectedRevision + 1`.
- Actor and tenant identifiers on the proposed record must match the supplied scope.
- Every proposal carries a stable operation ID, a SHA-256 payload digest, and a UTC creation timestamp.
- The normalized adapter result distinguishes `applied`, `conflict`, `not_found`, and `duplicate`.

## Required production adapter behavior

A real adapter must enforce, atomically:

1. Authenticated actor and tenant predicates derived from verified server-side identity, not request payloads.
2. Resource ownership and resource-type predicates for the scoped record.
3. Create-if-absent or compare-and-swap revision check and write in one SQL statement or transaction.
4. Unique operation/idempotency identity scoped to the tenant, bound to the immutable payload digest.
5. A conflict response with the actual current revision, without overwriting newer state.
6. Durable audit events and least-privilege database credentials/RLS or equivalent tenant isolation.

A read-then-write sequence without a transaction/conditional write is not atomic and does not satisfy this contract. A database response that merely claims `applied` is not proof of correct SQL, isolation, or authorization.

## Safety boundary

This module performs no database access, authentication, authorization, locking, retries, persistence, or external effects. It validates proposal/result shapes and revision relationships only. It does not prove that the adapter performed an atomic operation or that the caller owns the resource.

The existing task-execution and work-context transition functions remain pure state transitions. Production integration must combine authenticated scope verification, capability/approval checks, and this persistence boundary immediately before sensitive writes.

## Evaluation

Tests cover create-if-absent, revision increments, scope binding, applied/conflict/not-found/duplicate outcomes, malformed inputs, accessors, digest/timestamp validation, revision overflow, Unicode identifiers, and input isolation. CI and Security Audit are required before merge. No production schema, migration, RLS policy, or live database was changed.
