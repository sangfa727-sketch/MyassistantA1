# FX Paper Journal — Persistent Storage Contract (v1)

## Status and scope

This document defines the persistence boundary for the Math Foundation FX paper journal introduced in v1.39.0. It is a design contract only: it does **not** create tables, run migrations, connect a database, or claim that journal events are durable today.

The existing `replayFxPaperJournal()` remains the deterministic domain replay engine. A future storage adapter must preserve its validation and lifecycle semantics rather than duplicating or weakening them.

## 1. Isolation and authority

Every journal stream is scoped by all of:

- `tenant_id`: owning tenant / workspace;
- `account_id`: paper account within that tenant;
- `journal_id`: independent append-only journal stream.

The authenticated server context determines tenant and account scope. Never trust tenant/account identifiers supplied only in a request body. Every read, append, checkpoint, export, and recovery query must include the full scope. Cross-tenant access must fail closed and must not reveal whether another tenant's identifiers exist.

A user may access a stream only through an explicit server-side authorization check. Database row-level security (or an equivalent mandatory policy layer) is defense in depth, not a substitute for server authorization.

## 2. Event envelope and schema evolution

Persist an immutable envelope containing:

- `event_id`: client-generated idempotency identifier, unique within a journal stream;
- `tenant_id`, `account_id`, `journal_id`: server-derived scope;
- `sequence`: server-assigned, strictly increasing integer within the stream;
- `event_type`: currently `trade-opened`, `trade-updated`, or `trade-closed`;
- `schema_version`: positive integer identifying the stored payload contract;
- `occurred_at`: validated event time;
- `recorded_at`: server/database time when committed;
- `payload`: canonical JSON payload accepted by the domain validator;
- `previous_hash`, `event_hash`: tamper-evidence chain fields.

Do not silently reinterpret old payloads. A new schema version requires an explicit deterministic upcaster or a version-aware replay path, fixtures for every supported version, and a documented compatibility policy. Unknown versions must fail closed.

The current replay engine requires strictly increasing event sequence and timestamps. The adapter must enforce this per stream and must not reorder events to make invalid input pass.

## 3. Atomic append and idempotency

An append operation must execute in one database transaction:

1. Derive and authorize the stream scope from trusted server context.
2. Lock the stream-head row (or use an equivalent serializable compare-and-swap mechanism).
3. Look up `event_id` within the scoped stream.
   - If the existing canonical event envelope is byte-for-byte equivalent in its immutable client fields and payload, return the original committed result as an idempotent retry.
   - If the same ID is reused with different content, reject with an idempotency conflict. Never overwrite the prior event.
4. Validate event schema, lifecycle transition, and timestamp against the current stream head and replay state.
5. Allocate the next sequence on the server. Clients must not choose or override sequence values.
6. Compute the event hash from a documented canonical serialization and the previous committed hash.
7. Insert the event and advance the stream head in the same transaction.
8. Commit before reporting success.

A transaction failure must leave neither a partial event nor an advanced head. Concurrent appends to one stream must serialize; concurrent appends to different streams should not contend on a global lock. Unique constraints must independently protect `(tenant_id, account_id, journal_id, event_id)` and `(tenant_id, account_id, journal_id, sequence)`.

The adapter must not treat a timeout as proof of failure. On retry, it must resolve the original event ID and return the committed result if the first transaction actually succeeded.

## 4. Lifecycle and correction policy

The domain lifecycle remains:

- one `trade-opened` event per `trade_id`;
- zero or more `trade-updated` events while open;
- at most one `trade-closed` event;
- no updates or closes after close;
- no duplicate event IDs;
- strictly increasing stream sequence and event timestamps.

No event row may be updated or deleted through application roles. Corrections must use a separately designed, explicit compensating-event model. The current v1.39.0 replay engine does not yet define compensating event types; therefore the first persistence adapter must reject correction requests rather than inventing semantics.

Administrative repair must be separately privileged, ticketed, auditable, and must never silently rewrite historical rows or hashes.

## 5. Tamper evidence and audit

Use a hash chain per journal stream:

`event_hash = SHA-256(canonical(event envelope without event_hash, including previous_hash))`

Canonical serialization must define key ordering, Unicode handling, number representation, null handling, and UTF-8 encoding. Hash calculation must be deterministic across supported runtimes. Store the algorithm/version identifier.

A hash chain detects accidental or unauthorized mutation when verified from a trusted anchor; by itself it does not prevent a privileged database operator from rewriting the entire chain. Stronger tamper evidence requires periodically anchoring stream-head hashes outside the database under separately controlled credentials (for example, signed audit receipts or immutable external storage). Do not claim cryptographic immutability without such an independent anchor.

Record append actor, request/correlation ID, authorization decision reference, and server timestamp in a separate audit record or immutable event metadata. Never store credentials, access tokens, or unnecessary personal data in event payloads.

## 6. Replay, checkpoints, and recovery

- The authoritative history is the ordered event log, not a mutable trade-state row.
- Rebuild state by reading a consistent stream snapshot ordered by sequence and passing validated events through the domain replay engine.
- A checkpoint may accelerate recovery, but must include stream scope, last sequence, last event hash, schema version, replay-engine version, and a digest of the reconstructed state.
- A checkpoint is disposable derived data. Verify it against the event chain; if invalid or incompatible, discard it and replay from the beginning.
- Checkpoint creation must not block or alter appends beyond the minimum consistent snapshot needed.
- Recovery must detect sequence gaps, duplicate IDs, timestamp regressions, invalid hashes, unsupported schema versions, and lifecycle violations. Any such condition places the stream in a quarantined/read-only state until investigated.
- Export must preserve sequence, event IDs, timestamps, schema versions, and hash metadata so an offline verifier can reproduce the replay result.

## 7. Retention, privacy, and operational controls

- No silent deletion or mutation of financial journal events.
- Define retention and legal-hold policy before production deployment; deletion requests must be handled through an approved privacy/legal process without corrupting audit guarantees.
- Encrypt transport and storage; use least-privilege database roles.
- Separate append, read, checkpoint, and administrative repair permissions.
- Apply rate limits and payload-size limits at the API boundary.
- Monitor append conflicts, authorization failures, hash mismatches, replay failures, sequence gaps, and quarantined streams.
- Backups and restore procedures must be tested. A backup is not considered recoverable until restored and replay-verified.

## 8. Minimum acceptance tests for a future adapter

1. Two tenants with identical account/journal/event IDs remain isolated.
2. Same event ID + same payload returns one committed event and one sequence under retries.
3. Same event ID + different payload returns conflict without mutation.
4. Parallel appends to one stream receive unique contiguous sequences and valid hash links.
5. Parallel appends to separate streams do not share a global sequence.
6. Simulated failure between insert and head update rolls back both.
7. Timeout after commit followed by retry returns the original committed event.
8. Duplicate, stale, out-of-order, or invalid lifecycle events are rejected.
9. Direct application-role UPDATE/DELETE attempts are denied.
10. Tampered payload, sequence, previous hash, or event hash is detected during verification.
11. Unknown schema versions and invalid checkpoints fail closed and recover by full replay when possible.
12. Backup restore reproduces identical ordered events, hashes, trade states, and realized PnL.
13. Unauthorized cross-tenant reads and writes are denied at both API and database policy layers.
14. Audit metadata is present without leaking secrets or unnecessary personal data.

## 9. Explicit non-goals

This contract does not implement a database adapter, SQL migration, API route, authentication system, broker integration, live order placement, risk reservation, or atomic trade admission. In particular, the snapshot-based risk gate remains vulnerable to concurrent admissions until a separate account-scoped atomic risk-reservation design is implemented and tested.

## Production gate

Do not deploy a persistence adapter until its schema and migration have been reviewed separately, tenant isolation and append concurrency tests pass against the target database, backup/restore replay is verified, and the exact production migration receives its own explicit approval.
