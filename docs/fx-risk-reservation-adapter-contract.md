# FX Risk Reservation Persistence Adapter Contract

**Status:** Provider-neutral design; not an implementation or production-readiness claim.  
**Math Foundation baseline:** v1.50.0  
**Scope:** Persistence adapter contract for reserve, consume, release, and bounded expiry orchestration.

## 1. Purpose and guarantee boundary

The Math Foundation command modules are deterministic/provider-neutral orchestration. A persistence adapter is responsible for database semantics that the core cannot provide: tenant isolation, account-level serialization, atomic commit/rollback, durable idempotency, conditional writes, trusted database time, and recovery after process failure.

This contract defines the minimum adapter behavior before any provider-specific implementation is accepted. It does not select a database, prescribe SQL, add a scheduler, or claim that the current application has atomic FX reservations.

## 2. Required transaction runner

The adapter exposes the equivalent of:

```js
transactionRunner(scope, async transaction => {
  // Every persistence read and write uses this transaction handle.
  return execute(transaction, scope);
});
```

Requirements:

- Begin a real database transaction before invoking the callback.
- Bind every callback operation to the exact transaction/connection handle supplied.
- Commit only after the callback resolves successfully; roll back on every thrown error.
- Do not return a successful command result to the caller until commit has succeeded.
- If commit outcome is unknown because the connection drops, require the caller/worker to resolve it by retrying the same idempotency identity.
- Retry only classified transient serialization/deadlock failures, with a strict bounded retry count and backoff. Re-run the entire transaction callback from a fresh snapshot.
- Preserve the same tenant, account, operation, idempotency key, and request digest across retries. Never create a new logical command identity during an infrastructure retry.
- Never perform network calls, notifications, broker actions, or other irreversible side effects inside a callback that may be retried.

A transaction handle must not be a decorative object or a wrapper that silently routes some queries through a different connection.

## 3. Tenant/account scope and serialization

Every read and write must be scoped by both `tenantId` and `accountId`. A reservation identifier, idempotency key, or position identifier alone is never sufficient authorization or isolation.

The adapter must provide one serialization boundary shared by:

- admission/reservation creation;
- lazy expiry performed during admission;
- consume into a paper position;
- explicit release;
- background expiry-worker batches;
- risk-policy and account risk-state version changes.

Acceptable implementation strategies depend on the selected database, but must establish equivalent correctness to a per-account serialized state transition. Examples may include a locked account-risk-state row or serializable transactions with proven conflict detection and retry. A process-local mutex is insufficient across multiple instances.

Different accounts should be able to progress independently; a single global lock is not an acceptable default.

**Lock ordering:** define one consistent lock order for account risk state, reservation rows, position rows, and idempotency records. Document it and test deadlock behavior. Do not introduce a worker-only lock that admission/consume/release do not participate in.

## 4. Durable idempotency

Enforce a durable unique identity over:

`(tenant_id, account_id, operation, idempotency_key)`

The row must also retain the trusted canonical request digest and the complete original outcome required for replay.

- The digest is computed by trusted server infrastructure from the Math Foundation canonical JSON bytes; never trust a client-supplied digest.
- Same scoped key + same digest returns the original outcome without repeating domain writes.
- Same scoped key + different digest returns a conflict and must not mutate the existing outcome.
- Resolve concurrent insert races using the database uniqueness mechanism inside the transaction.
- Store the outcome in the same transaction as the reservation/position mutations it describes.
- Retain idempotency records for at least as long as the related reservation and audit history can be retried or queried.
- A worker batch key/digest is stable for retries of one logical batch. A later logical batch must use a new identity; otherwise replay would correctly return an old result and prevent progress.

For expiry workers, the scheduler/worker coordinator must define how logical batch identity is advanced. Do not derive a fresh key on every retry, and do not reuse a completed key for a later scan.

## 5. Reservation persistence invariants

The adapter must enforce and preserve these invariants:

1. Reservation rows are tenant/account scoped and carry a monotonic version.
2. Only valid state transitions are persisted; terminal states are not reopened.
3. Active reservations contribute to reserved risk and open-position capacity exactly once.
4. Consuming a reservation and creating its paper position are one atomic transaction.
5. A unique constraint or equivalent invariant prevents more than one paper position from being created for one reservation.
6. Release/expiry removes the reservation from active capacity exactly once while preserving immutable history.
7. Risk amount and other authoritative monetary values are persisted as exact decimal representations, never binary floating-point values.
8. Policy/account risk-state version changes serialize with admission and invalidate stale snapshots.
9. Tenant/account identity must be checked on every mutation, including conditional updates and lookups by reservation ID.
10. Invariant violations fail closed and are surfaced for reconciliation; never silently delete or rewrite history to make aggregates match.

## 6. Callback contracts

The callback signatures below are semantic contracts. Exact names may be adapted to a provider, but transaction binding, scope, and return semantics may not.

| Callback | Required behavior |
|---|---|
| `findIdempotencyRecord(tx, scope)` | Read by tenant/account/operation/key; return one durable record or null. |
| `persistIdempotencyRecord(tx, scope, result)` | Insert the outcome atomically; uniqueness conflicts must be resolved safely, not overwritten. |
| `loadReservation(tx, scope, reservationId)` | Read only within tenant/account scope and return the authoritative version/state. |
| `loadAdmissionInput(tx, scope)` | Build a coherent, trusted snapshot after serialization is established. |
| `createReservation(tx, scope, admission)` | Insert one reservation using trusted server-generated identifiers/timestamps and exact decimal values. |
| `updateReservation(tx, scope, next, expectedVersion)` | Conditional update scoped by tenant/account/id/version/current state; report success only if exactly one row changed. |
| `createPaperPosition(tx, scope, reservation, payload)` | Insert the paper position in the same transaction; enforce unique reservation linkage. |
| `findPaperPositionByReservation(tx, scope, reservationId)` | Return only the matching scoped position; detect duplicates as an invariant violation. |
| `loadExpiredReservations(tx, scope, limit)` | Use database time, select only ACTIVE rows with expiry deadline <= that time, order deterministically, and return no more than limit rows plus the same trusted time value. |

For the expiry worker, `updateReservation` must return literal `true` only when exactly one ACTIVE row at the expected version was updated. Return `false` for zero rows; throw on database/constraint errors. The worker aborts the complete batch when any conditional update fails.

The expiry loader must not use application-host wall-clock time. The selected rows and returned `nowMs` must be consistent with the transaction's database clock semantics.

## 7. Expiry worker scheduling and batch progression

The scheduler is separate from the Math Foundation worker. It must provide:

- A bounded batch size within the core's accepted range (1–500).
- A durable logical batch identity (idempotency key + digest).
- A lease or equivalent scheduler coordination mechanism to reduce duplicate work, while correctness still relies on database serialization and conditional updates.
- Stable retry identity for the same logical batch after timeout, crash, or transient database failure.
- A new identity for the next logical batch after the previous batch is durably committed.
- Fair deterministic selection so old expired rows cannot starve indefinitely.
- Metrics for scan count, expired count, oldest expiry lag, retry count, conflict count, and batch duration.

A lease is an efficiency mechanism, not the correctness boundary. Lease expiry may cause duplicate workers; the database transaction, account serialization, idempotency uniqueness, and conditional state transitions must still make duplicates safe.

If a batch fails after some updates but before idempotency persistence, the database must roll back every update. If commit succeeds but the worker loses the response, replay with the same batch identity must return the committed outcome without repeating updates.

## 8. Retry, timeout, and restart behavior

- Retry only errors classified as transient by the chosen database driver/provider.
- Use bounded attempts, jittered backoff, and observable exhaustion.
- Never retry validation, authorization, digest conflict, invariant, or permanent constraint failures as though they were transient.
- Unknown commit outcome is resolved through idempotency lookup, not by assuming rollback.
- On restart, reconstruct active risk holds from durable ACTIVE reservation rows and reconcile them with open paper positions.
- Detect orphan positions, consumed reservations without positions, duplicate positions, invalid terminal transitions, and aggregate mismatches.
- Quarantine affected accounts from new admission until reconciliation is complete.
- Keep an append-only audit trail for actor, operation, reason, correlation ID, timestamps, and state/version transitions. Do not log secrets or unnecessary personal data.

## 9. Required provider conformance tests

A provider adapter cannot be considered complete based only on unit tests or an in-memory stub. Run integration tests against the actual target database and deployment topology:

1. Concurrent same-key/same-digest admission creates exactly one reservation and returns one stable result.
2. Concurrent same-key/different-digest requests produce one winner and one conflict.
3. Two individually admissible concurrent requests that collectively exceed risk budget cannot both commit.
4. Two individually admissible concurrent requests that collectively exceed position capacity cannot both commit.
5. Different accounts make progress without a global serialization bottleneck.
6. Tenant A cannot read or mutate Tenant B rows, even with colliding IDs.
7. Account A cannot read or mutate Account B rows within the same tenant.
8. Admission racing with expiry never counts an expired reservation as active.
9. Consume racing with expiry cannot create a position from an expired reservation.
10. Consume racing with release yields exactly one valid terminal outcome.
11. Duplicate expiry workers cannot double-transition rows or corrupt batch outcomes.
12. A stale conditional update aborts and rolls back the entire expiry batch.
13. Failure after position insert but before reservation update/commit leaves neither partial effect.
14. Failure after reservation update but before idempotency persistence rolls back the whole command.
15. Commit-success/response-loss followed by same-key retry returns the original result.
16. Process restart reconstructs active reservations and reconciles paper positions deterministically.
17. Risk policy version change invalidates an in-flight admission snapshot.
18. Exact decimal values survive write/read/aggregate round trips without precision loss.
19. Application roles cannot bypass tenant/account scope or mutate immutable audit history.
20. Lock ordering and bounded retry behavior survive concurrent load without unbounded retry storms.

Capture database/provider version, isolation level, schema revision, test topology, concurrency level, and evidence artifacts with every conformance run.

## 10. Security and operations

- Derive tenant/account scope from authenticated server-side context, not request-body claims.
- Apply least-privilege database roles; separate runtime command permissions from migration/administration permissions.
- Enforce row-level security where supported as defense in depth, but do not treat RLS as a substitute for scoped query predicates and transaction design.
- Never expose database credentials, raw SQL errors, internal lock details, or idempotency digests to untrusted clients.
- Audit all privileged state transitions and alert on cross-scope attempts, invariant failures, expiry lag, repeated serialization failures, and reconciliation quarantine.
- Backups and point-in-time recovery must include reservations, positions, idempotency outcomes, risk policy versions, and audit history consistently.

## 11. Implementation gates

Before provider-specific implementation:

1. Explicitly select and approve the database provider and deployment topology.
2. Review the provider-specific schema and migration as a separate change.
3. Prove the transaction/locking strategy with actual concurrent integration tests.
4. Verify tenant/account isolation, idempotency uniqueness, exact decimal persistence, expiry, and restart recovery.
5. Complete a read-only production migration preflight.
6. Obtain explicit approval for the specific production migration before applying it.

Until all gates pass, Math Foundation v1.50.0 remains provider-neutral orchestration only. Do not describe the FX reservation lifecycle as production-safe or connected to a real persistence adapter.
