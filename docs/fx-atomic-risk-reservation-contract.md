# FX Atomic Risk Reservation — Provider-Neutral Runtime Contract (v1)

## Status and scope

This document defines the runtime contract that must close the concurrency gap between `evaluateFxRiskAdmission()` and a future FX paper-trading admission flow. It is a provider-neutral design contract only. It does **not** create a database schema, run a migration, select a database provider, expose an API, connect a broker, or place orders.

The existing Math Foundation evaluator remains a pure deterministic decision function. A future runtime adapter owns trusted-state loading, transaction boundaries, reservation persistence, idempotency, expiry, release, and recovery. The adapter must not weaken the evaluator's fail-closed checks.

The first implementation is limited to paper-trading risk reservations. Live trading and broker execution are explicitly out of scope.

## 1. Trust boundary and account isolation

- Derive tenant, authenticated principal, and account scope from verified server-side authentication and authorization context. Never accept these as authoritative from request JSON.
- Every reservation, account risk snapshot, open-position aggregate, idempotency key, and state transition is scoped by tenant + account.
- Every database read/write and uniqueness constraint must include the complete tenant/account scope.
- Reject cross-account identifiers without disclosing whether another account's reservation exists.
- Account base currency and all risk amounts must come from trusted account configuration and trusted server-side calculations. Currency membership must be checked against the application's approved ISO-4217 registry; three-letter syntax alone is insufficient.
- Clients may request a proposed trade and supply a caller idempotency key, but may not set authoritative risk amounts, account currency, current exposure, reservation status, server timestamps, or expiry time.

## 2. Reservation state machine

Each reservation has an immutable identity and a controlled lifecycle:

- `ACTIVE`: capacity is held and included in reserved risk/position counts.
- `CONSUMED`: the reservation was atomically converted into a paper open-position record; it no longer counts as reserved because the resulting open position now counts as exposure.
- `RELEASED`: explicitly cancelled before consumption; it no longer holds capacity.
- `EXPIRED`: server determined the active reservation passed its expiry deadline; it no longer holds capacity.

Allowed transitions:

- `ACTIVE → CONSUMED`
- `ACTIVE → RELEASED`
- `ACTIVE → EXPIRED`

Terminal states cannot transition again. A release/consume/expire request against a terminal reservation is an idempotent no-op only when it repeats the same terminal outcome; conflicting terminal outcomes must return a state conflict. Never silently reopen a reservation.

Reservation records must retain their original amount, currency, account scope, creation time, expiry, idempotency key, and terminal transition metadata for audit. Do not hard-delete financial reservation history through application roles.

## 3. Atomic admission transaction

A successful admission must perform the following logical operation in one account-scoped transaction or equivalent serializable compare-and-swap boundary:

1. Authenticate and authorize the caller; derive tenant/account scope from trusted context.
2. Validate the caller idempotency key and canonical proposed-trade request.
3. Acquire an account-scoped serialization primitive (for example, lock the account risk-state row or compare-and-swap a monotonically increasing risk-state version). Do not use a global lock.
4. Resolve the idempotency key within tenant/account scope:
   - Same key + same canonical request returns the original reservation/result.
   - Same key + different canonical request returns an idempotency conflict.
5. Determine expiry using trusted server/database time. Mark expired active reservations as `EXPIRED` within the same transaction before computing current reserved capacity. Expiry is based on the stored server-side deadline, not client time.
6. Read a transactionally consistent view of open risk, active reserved risk, open positions, active reserved positions, account currency, risk policy, and market/risk snapshot metadata.
7. Invoke the existing fail-closed risk admission evaluator using only trusted state. Reject if any evaluator check is blocked or any required state is missing, stale, inconsistent, or unverifiable.
8. Insert exactly one `ACTIVE` reservation with a server-generated reservation ID, server-created timestamp, server-calculated expiry, trusted risk amount/currency, account scope, and canonical request digest.
9. Advance the account risk-state version (or equivalent serialization token) in the same transaction.
10. Commit before returning success. A rollback must leave neither a reservation nor a version increment.

No success response may be emitted before commit. If the caller times out after commit, a retry with the same idempotency key must return the original reservation, not create another hold.

A check performed outside the transaction followed by a later reservation insert is prohibited: it reintroduces the time-of-check/time-of-use race.

## 4. Risk and capacity accounting invariants

- Active reservations count toward both aggregate risk and open-position capacity.
- Consumed reservations stop counting as reserved only in the same atomic operation that creates the corresponding open paper position. The new open position must replace—not duplicate—the reservation's contribution.
- Released and expired reservations do not count toward current reserved capacity, but remain in immutable audit history.
- A reservation's risk amount is positive, finite, exact-decimal data in account base currency. Do not use binary floating-point arithmetic for authoritative totals.
- Projected risk is: current open risk + active reserved risk + proposed risk.
- Projected positions are: current open positions + active reserved positions + one proposed position.
- Equality with the configured maximum is allowed only if the existing evaluator's policy says so; any amount/count above the maximum must deny admission.
- Open-risk updates, reservation consumption, and reservation release must serialize on the same account risk-state boundary. Avoid double-counting during conversion from reserved to open.
- Risk policy changes must increment the account risk-state version and force pending admission attempts to re-read policy before commit.

## 5. Idempotency and request identity

- Idempotency keys are mandatory for reserve, consume, release, and other externally retryable commands.
- Enforce uniqueness within tenant/account and operation scope.
- Persist a canonical request digest that covers all immutable command inputs relevant to the outcome. Define canonical JSON rules explicitly (key ordering, Unicode normalization, number representation, null handling, UTF-8).
- A repeated key with identical request content returns the original outcome.
- A repeated key with different content returns a conflict and must not mutate the original record.
- Idempotency retention must be at least as long as the reservation/audit retention period; do not expire keys while a reservation can still be active or retried.
- A transport timeout is an unknown outcome, not proof of rollback. Resolve by idempotency lookup.

### Canonical request encoding used by the Math Foundation core

The provider-neutral canonicalizer defines the request bytes to be hashed as follows:

- Accept only JSON-compatible null, booleans, strings, safe-integer numbers, arrays, and plain objects. Monetary/decimal values must be decimal strings; floating-point numbers are rejected.
- Normalize string values and object keys to Unicode NFC. Reject object-key collisions after normalization.
- Sort object keys by JavaScript UTF-16 code-unit ordering; preserve array order. Preserve explicit null values.
- Reject undefined values, sparse arrays, symbols, accessors/getters, non-enumerable properties, custom array properties, cycles, and non-plain objects.
- Enforce bounded input: maximum nesting depth 32, 10,000 visited nodes, 1,000 array elements, 256 object keys, 8,192 UTF-16 code units per string, and 65,536 UTF-16 code units in serialized canonical JSON.
- Serialize the normalized value with JSON.stringify. The trusted server computes SHA-256 over the UTF-8 bytes of this exact canonical JSON and stores the lowercase 64-character hexadecimal digest. Never trust a digest supplied by the client.
- The canonicalizer intentionally does not calculate a cryptographic digest itself; the trusted runtime owns hashing and must use the exact UTF-8 encoding above.

The pure idempotency resolver scopes identity by tenant, account, operation, and caller key. A matching digest replays the stored result; a different digest conflicts. Persistence must enforce a unique constraint over those four scope columns and resolve concurrent insert races transactionally. The resolver alone does not provide persistence or cross-process deduplication.

## 6. Expiry, release, and cleanup

- Expiry is assigned by the server from a bounded policy; clients cannot choose arbitrary TTLs or extend deadlines.
- Use database/server time as the authoritative clock. Define and monitor clock-skew assumptions.
- An expired active reservation must stop counting exactly once. Lazy expiry during admission is required; a background sweeper may additionally transition expired rows for operational hygiene.
- The sweeper must be idempotent, account-scoped, bounded, and safe to run concurrently with admission and release. It must use the same serialization primitive or conditional state transition.
- A release must be authorized, idempotent, and recorded with actor, reason code, request/correlation ID, and server timestamp.
- Never release a reservation merely because a client disconnected or a UI timed out; first resolve whether the reservation committed and whether the caller is authorized to cancel it.

## 7. Atomic consumption into a paper position

Consumption is a state conversion, not a second admission:

1. Lock/serialize the account risk state.
2. Resolve the reservation and verify tenant/account scope, `ACTIVE` state, non-expiry, and expected reservation version.
3. Validate the paper-position payload against the reservation's approved symbol, direction, size, stop/risk amount, and account currency. Any material risk increase requires a new admission; do not silently resize the reservation.
4. In one transaction, create the paper open-position/journal reference, mark the reservation `CONSUMED`, and advance account risk-state version.
5. Enforce uniqueness so a retry cannot create a second position for the same reservation.
6. Commit before reporting consumption success.

If the paper position cannot be created, the reservation must remain `ACTIVE` after rollback. If the reservation expired or was released first, consumption must fail closed.

## 8. Failure handling and recovery

- Transaction rollback must leave no partial reservation, no partial position conversion, and no version increment.
- Handle deadlocks/serialization failures with bounded retries using the same idempotency key; never generate a new key for a retry of the same logical command.
- After process restart, reconstruct active holds from authoritative reservation rows and reconcile against open paper positions.
- Detect and quarantine account state when invariants fail: duplicate active holds for one idempotency key, negative/invalid amounts, currency mismatch, reservation-position double count, impossible state transition, stale version, or inconsistent aggregate.
- Quarantined accounts must deny new admissions until reconciliation is complete. Do not auto-correct by deleting or rewriting history.
- Emit operational telemetry for admission denials by reason, transaction conflicts, retries, expiry lag, stale snapshots, idempotency conflicts, and reconciliation failures. Do not log secrets or unnecessary personal data.

## 9. Minimum conformance and concurrency tests

A future adapter is not acceptable until automated tests demonstrate:

1. Two tenants/accounts with colliding caller IDs and idempotency keys remain isolated.
2. Same account + same idempotency key + same request produces exactly one active reservation under concurrent retries.
3. Same key + different request produces a conflict and no extra reservation.
4. Two simultaneous admissions that individually fit but collectively exceed the risk budget cannot both succeed.
5. Two simultaneous admissions that collectively exceed the position limit cannot both succeed.
6. Parallel admissions in different accounts do not share a global serialization lock.
7. Snapshot freshness and risk policy are revalidated inside the atomic transaction boundary.
8. Expired reservations stop counting once, including concurrent admission/sweeper races.
9. Release racing with consume yields exactly one valid terminal transition.
10. Consume racing with expiry cannot create a position from an expired reservation.
11. Reservation-to-position conversion preserves aggregate exposure without a temporary double count or capacity gap.
12. Failure after reservation insert but before transaction commit rolls back all writes.
13. Timeout after commit followed by retry returns the original result.
14. Restart/recovery reconstructs active reservations and reconciles positions deterministically.
15. Application roles cannot mutate or delete immutable reservation history.
16. Risk-policy version changes invalidate an in-flight stale admission.
17. Currency conversion is never implicit; mismatched or unapproved currencies deny admission.
18. Exact decimal arithmetic is preserved at every persistence and aggregation boundary.

Concurrency tests must use the actual target database/transaction semantics once a provider is selected; in-memory mocks alone are insufficient evidence.

## 10. Explicit non-goals and production gate

This contract does not implement a provider-specific adapter, schema, migration, API endpoint, scheduler, broker adapter, live trading, or order execution. It does not claim the current application has atomic risk reservations.

Before production implementation:
- select and explicitly approve the database provider;
- review the provider-specific schema and migration separately;
- prove transaction isolation/locking or CAS behavior under concurrent load;
- pass all conformance tests against the actual target database;
- verify restart recovery, expiry, idempotency, tenant isolation, and audit history;
- run a read-only production migration preflight;
- obtain explicit approval for that specific production migration before apply.

Until these gates pass, `evaluateFxRiskAdmission()` remains a pure decision evaluator and must not be presented as a production-safe reservation system.


## 11. Provider-neutral transaction boundary implementation (Math Foundation v1.46.0)

The pure runtime coordinator exports `runFxRiskReservationUnitOfWork()`. It accepts a trusted tenant/account scope, operation, mandatory idempotency key, trusted canonical request digest, an adapter-supplied `transactionRunner(scope, work)`, and an application `execute(transaction, scope)` callback.

The coordinator validates the command identity and operation, freezes the transaction scope, and invokes the application callback only through the adapter-provided transaction callback. Errors propagate unchanged so the adapter can roll back. The same immutable command identity is supplied on every adapter-controlled retry.

**Guarantee boundary:** this module does not open a database connection, create a transaction, acquire a lock, enforce a unique constraint, commit, roll back, or prove isolation. The adapter must guarantee tenant/account isolation, account-scoped serialization, atomic commit/rollback, and safe retry semantics. The application callback must perform every read/write through the supplied transaction handle and must not perform external side effects because the adapter may retry it. Do not report a reservation or paper-position operation as committed until the adapter resolves successfully after commit.

The conformance tests use a deterministic adapter stub to verify callback placement, error propagation, stable retry identity, and input validation. They are **contract tests only**, not evidence of database concurrency safety. Actual concurrent admission/consume/expiry tests remain blocked until a database provider is selected and an adapter is implemented.


## 12. Reserve-command orchestration implementation (Math Foundation v1.47.0)

The provider-neutral `runFxRiskReservationAdmissionCommand()` composes the reserve path inside the transaction boundary:

1. Look up the tenant/account/operation/idempotency-key record.
2. Replay the original result or return a conflict without running expiry or admission when a record already exists.
3. Expire active reservations using trusted server/database time supplied through the adapter callback.
4. Load one trusted capacity/admission input snapshot and run the existing pure reservation-admission composition.
5. On allow, create the active reservation; on deny, do not create a reservation.
6. Persist the original outcome under the scoped idempotency identity before the adapter commits.

All callbacks receive the adapter transaction handle and must use only that handle for persistence reads/writes. Callback errors propagate so the adapter can roll back. The adapter remains responsible for scoped uniqueness, account serialization, snapshot consistency, server time, commit/rollback, and retry safety.

**Guarantee boundary:** this coordinator does not implement expiry SQL, a database transaction, locking, unique constraints, persistence, or cross-process concurrency. The tests use an adapter stub and establish orchestration order/short-circuit behavior only. They do not establish database atomicity or production readiness. The reserve and consume-to-paper-position commands are implemented as provider-neutral orchestration; release and expiry worker orchestration remain separate follow-up work.


## 13. Consume-to-paper-position orchestration implementation (Math Foundation v1.48.0)

The provider-neutral `runFxRiskReservationConsumeCommand()` performs the consume command within the adapter-owned transaction:

1. Resolve the scoped `consume` idempotency identity and replay/conflict before loading mutable state.
2. Load the reservation, its trusted approved position terms, and authoritative server/database time through the same transaction.
3. Require the requested paper-position payload to be canonically identical to the reservation's approved terms. A material change requires a new risk admission.
4. Invoke the existing pure reservation transition evaluator with the trusted account scope, expected version, server time, and position ID.
5. If expiry takes precedence, update the reservation to `EXPIRED`, persist that outcome, and do not create a position.
6. If consumption is allowed, create the paper position, update the reservation to `CONSUMED`, and persist the idempotency result before commit.
7. For an already-consumed reservation, require an existing matching paper position; otherwise fail closed as an invariant violation.

Every persistence callback receives the adapter transaction handle. Errors propagate unchanged so the adapter can roll back the position insert, reservation update, and idempotency write together. The adapter must enforce a unique position per reservation and account-scoped serialization. The command never performs external side effects.

**Guarantee boundary:** this is provider-neutral orchestration and deterministic adapter-stub coverage only. It does not implement a database transaction, locking, unique constraints, persistence, cross-process retries, or concurrency guarantees. A real adapter must prove that a position cannot commit without its reservation becoming `CONSUMED`, and vice versa, using the selected database's transaction semantics and concurrent/restart integration tests.


## 14. Release-command orchestration implementation (Math Foundation v1.49.0)

The provider-neutral `runFxRiskReservationReleaseCommand()` performs a release command inside the adapter-owned transaction:

1. Resolve the scoped `release` idempotency identity before loading mutable reservation state; replay the original result or return a digest conflict without further work.
2. Load the reservation and authoritative server/database time through the same transaction, and verify the requested reservation identity.
3. Invoke the existing pure lifecycle evaluator with the trusted account scope, expected reservation version, and server time.
4. If expiry takes precedence, transition the active reservation to `EXPIRED`; otherwise transition it to `RELEASED`.
5. Persist the state update only when the evaluator reports a transition, then persist the idempotency outcome before commit.
6. Repeated release of an already-released reservation is a terminal idempotent no-op; stale versions and conflicting terminal outcomes fail closed.

Every persistence callback receives the adapter transaction handle. Errors propagate unchanged so the adapter can roll back the reservation update and idempotency write together.

**Guarantee boundary:** this remains provider-neutral orchestration with deterministic adapter-stub tests. It does not implement database locking, unique constraints, transaction isolation, persistence, cross-process concurrency, or production readiness. The adapter must serialize release against consume, expiry, and admission using the same account-scoped transaction boundary and prove the behavior against the selected database.


## 15. Expiry-worker orchestration implementation (Math Foundation v1.50.0)

The provider-neutral `runFxRiskReservationExpiryWorker()` processes one bounded tenant/account-scoped expiry batch inside the adapter-owned transaction:

1. Resolve the scoped `expire` idempotency identity before querying mutable reservation rows; replay the original batch result or return a digest conflict without querying.
2. Load one trusted database timestamp and at most the requested batch size of active reservations whose stored expiry deadline is at or before that timestamp.
3. Reject malformed snapshots, duplicate reservation IDs, cross-account rows, and any row that does not satisfy the pure lifecycle evaluator's expiry transition.
4. Apply each transition with a conditional update using the observed reservation version. The adapter callback must return `true` only when exactly one ACTIVE row at that version was updated; otherwise abort and roll back the entire batch so the worker can retry from a fresh snapshot.
5. Persist the batch outcome under the scoped idempotency identity before commit. Replaying the same batch key/digest returns the original outcome without repeating updates.

The batch size is bounded to 1–500. Empty batches are successful idempotent no-ops. The worker performs no external side effects and relies on adapter-controlled retry using the same batch identity.

**Guarantee boundary:** this is provider-neutral orchestration and adapter-stub contract coverage only. It does not implement a scheduler, database query, lock, transaction, unique constraint, persistence, distributed lease, or cross-process concurrency guarantee. The real adapter must serialize expiry against admission, consume, and release on the same tenant/account risk-state boundary; select rows using trusted database time; use conditional versioned updates; and prove duplicate-worker, concurrent-transition, rollback, retry, and restart behavior against the selected database. The batch idempotency key and digest must be generated by trusted worker infrastructure and remain stable for retries of the same logical batch.
