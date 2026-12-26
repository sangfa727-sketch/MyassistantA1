# Accounting Journal — Neon Persistence Architecture Plan

## Status

Architecture and read-only discovery only. No SQL migration has been applied, no Neon branch has been changed, and no production data/schema has been modified.

Target repository revision: `447bf3d16c8b66e945a77ef51ef48ed649836052` (Math Foundation v1.57.0).

## 1. Verified current state

### Repository

- `replayJournalLifecycle(input)` is a deterministic in-memory replay engine.
- It validates event IDs, strictly increasing sequence, chronological timestamps, journal lifecycle transitions, and creates balanced compensating reversal entries.
- It does not persist events, allocate sequence numbers transactionally, provide cross-process idempotency, authorize users, or enforce accounting periods.
- The existing Neon transaction runner in `lib/math-foundation/adapters/neon/transaction.mjs` is FX-specific: it requires the five FX tables and their exact forced-RLS policy shape, sets both tenant and account scope, and locks an FX account-risk row. It must not be reused unchanged for accounting journals.
- Existing FX adapter patterns provide useful reference implementations for serializable transactions, bounded retry on SQLSTATE 40001/40P01, durable idempotency outcomes, audit rows, and real-Postgres integration tests.
- `docs/fx-paper-journal-storage-contract.md` provides a useful append-only/hash-chain contract, but its event types and lifecycle semantics are FX trade events, not accounting journal events.

### Neon project

Project: `MyassistantA1 backend` (`tiny-dream-67171265`).

Branches discovered:
- `production` — `br-damp-frost-b4cx7a7n` (default, ready).
- `a1-fx-reservation-dev` — `br-hidden-hall-b42clsp6` (ready, contains FX reservation persistence tables).
- `a1-fx-lifecycle-test` — `br-late-cell-b4wbr99v` (ready).
- `a1-neon-persistence` — `br-floral-glade-b4w6ru14` (archived; do not restore or mutate without a separate decision).
- `a1-auth-staging` — `br-odd-star-b4loue7u` (archived).

### Production read-only preflight

Read-only catalog queries against `production/neondb` confirmed:
- PostgreSQL 18.7.
- Public schema currently contains exactly `a1_messages` and `a1_sessions`.
- There is no existing migration-history table in the public schema.
- Neither existing chat table has RLS enabled or forced; no policies are present.
- The only public trigger found is `trg_a1_touch_session` on `a1_messages`.
- Existing table grants are held by `neondb_owner`.
- No accounting journal/ledger tables currently exist in production.

These chat/session findings are recorded for context only. This accounting work must not alter existing chat/session tables, trigger behavior, or Robot UI/rendering.

## 2. Required accounting persistence model

Use a tenant/workspace + accounting-book scope, not the FX-specific tenant + trading-account scope.

Proposed logical records:

1. **journal_streams**
   - `tenant_id`, `book_id`, `journal_id`
   - server-managed `last_sequence`, `last_event_hash`
   - lifecycle/replay schema version and stream status (active/quarantined)
   - unique scope key: (tenant_id, book_id, journal_id)

2. **journal_events** (authoritative append-only log)
   - scope columns repeated on every row
   - `event_id`, server-assigned `sequence`, `event_type`, `schema_version`
   - `occurred_at`, database-assigned `recorded_at`
   - canonical validated payload JSON
   - `previous_hash`, `event_hash`, hash algorithm/version
   - unique (tenant_id, book_id, journal_id, event_id)
   - unique (tenant_id, book_id, journal_id, sequence)
   - FK to the scoped stream row

3. **journal_idempotency** (durable command outcome)
   - tenant/book scope, operation, idempotency key, canonical request digest, committed result
   - unique (tenant_id, book_id, operation, idempotency_key)
   - same key + same digest returns the original result; same key + different digest is a conflict

4. **journal_audit** (append-only operational/security metadata)
   - actor, correlation/request ID, action, scope, timestamp, outcome/reason
   - no credentials or unnecessary personal data

The event log is authoritative. Any current-state projection or checkpoint is derived and rebuildable. Posted journal contents are immutable; correction is a separate compensating reversal journal.

## 3. Atomic append contract

A single append transaction must:

1. Receive tenant/book scope only from trusted authenticated server context; never trust request-body scope.
2. Authorize the actor for the book before accessing stream contents.
3. Establish or lock the exact scoped stream row. Use a per-stream lock/CAS, not a global sequence.
4. Resolve idempotency before allocating a new sequence:
   - same key and same canonical digest => return the prior committed result;
   - same key and different digest => reject conflict.
5. Load the current stream head and replay/validate the proposed lifecycle transition with the existing domain engine.
6. Assign the next sequence on the server and enforce monotonic occurred_at.
7. Compute a documented canonical SHA-256 hash linked to the prior event hash.
8. Insert the immutable event, update stream head, and write idempotency/audit outcomes in the same transaction.
9. Commit before returning success.

Unknown commit outcomes must be resolved by retrying the same idempotency key, never by assuming a timeout means rollback. Serialization/deadlock retries must be bounded and rerun the complete transaction callback.

## 4. Security and database boundary

- Create a dedicated accounting Neon adapter; do not couple it to FX table checks.
- Require a least-privilege runtime role. Never use `neondb_owner`, superuser, or BYPASSRLS for normal application requests.
- Enable and FORCE RLS on every accounting persistence table.
- Ensure exactly the intended tenant/book policy is active; reject missing, broadened, or extra permissive policies.
- Apply explicit grants: runtime append/read permissions only; deny UPDATE/DELETE/TRUNCATE on event and audit history. Use database triggers as defense in depth.
- Derive scope and actor from authenticated server context; API route must not accept authoritative tenant/book/actor fields from client JSON.
- Keep database credentials server-only. Never import the adapter into client components.
- Separate authorization from RLS; RLS is defense in depth, not the only authorization control.

## 5. Implementation sequence

1. **Provider-neutral contract and canonicalization**
   - Define strict command/event schemas, canonical JSON rules, digest/hash test vectors, and domain adapter contract.
   - Add deterministic tests for duplicate keys, conflicting keys, sequence gaps, timestamp regressions, reversal, and unknown schema versions.

2. **Dedicated Neon accounting transaction runner**
   - Generic trusted tenant/book scope.
   - Serializable transaction, scoped stream lock, bounded retry on 40001/40P01.
   - Runtime role and exact forced-RLS policy verification specific to accounting tables.
   - Mock-pool tests for commit/rollback/retry/unknown commit resolution.

3. **Schema migration**
   - Add the four scoped tables, constraints, indexes, RLS/FORCE RLS, narrow policies/grants, and append-only triggers.
   - Migration must be additive and isolated from chat/session and FX tables.
   - Test apply/reapply/rollback semantics on a disposable Neon migration branch; never apply directly to production as part of implementation.

4. **Real PostgreSQL integration**
   - Concurrent same-stream appends; separate-stream parallelism.
   - Same-key retry after simulated commit response loss.
   - Same key/different digest conflict.
   - Cross-tenant/book read/write isolation.
   - Direct UPDATE/DELETE/TRUNCATE denial.
   - Hash-chain verification and tamper detection.
   - Process restart and full replay recovery.

5. **API/auth integration**
   - Only after the actual A1 auth/tenant/book authorization contract is inspected and confirmed.
   - Add server-only commands and end-to-end tests; do not invent an auth context or accept scope from request JSON.

6. **Production gate**
   - Read-only preflight for schema prerequisites, migration history, conflicts, roles, grants, policies, constraints, triggers, locks, data impact, and backup/recovery.
   - Apply one reviewed migration at a time only after explicit approval for that exact production migration.
   - Verify full E2E behavior and database integrity after application.

## 6. Non-goals

- No production migration or schema/data mutation in this plan.
- No changes to FX persistence, existing chat/session tables, auth flows, or the Robot 3D body/rendering/animation.
- No claim of production readiness until actual authenticated end-to-end append/replay, isolation, concurrency, recovery, and backup/restore tests pass.
