# FX Risk Reservation — Neon Adapter Implementation Plan

**Status:** Provider-specific implementation plan; no schema, migration, or runtime adapter is implemented by this document.
**Math Foundation baseline:** v1.50.0
**Selected provider:** Neon Postgres (existing Assistant A1 backend project)
**Scope:** Convert the provider-neutral contract into an implementation sequence and explicit deployment gates.

## 1. Evidence from the current repository and Neon account

Repository inspection confirms:

- `package.json` already depends on `@neondatabase/serverless`.
- `lib/db.ts` uses the driver's `neon(DATABASE_URL)` HTTP query function for existing A1 sessions/messages.
- The existing chat API runs with Next.js `runtime = "nodejs"`.
- `.env.example` documents a Neon PostgreSQL `DATABASE_URL`.
- The existing database schema currently exposes only `public.a1_sessions` and `public.a1_messages`; no FX reservation, paper-position, idempotency, journal, or migration-history tables were found in the inspected default branch.
- The Neon account contains project **MyassistantA1 backend** (`tiny-dream-67171265`, PostgreSQL 18, `aws-us-east-2`). The current branch inventory shows `production` (`br-damp-frost-b4cx7a7n`) as the default/primary branch in `ready` state; `a1-fx-reservation-dev` (`br-hidden-hall-b42clsp6`) as a non-default child of `production` in `ready` state; and the older `a1-auth-staging` and `a1-neon-persistence` branches as archived. Branch state `ready` does not by itself prove application-level connection readiness.
- The repository's production/default branch and the Neon branch named `production` are distinct systems; GitHub merge status does not establish database availability or schema parity.

The schema inspection was read-only. No database rows or schema were changed.

## 2. Driver and transaction decision

Keep the current HTTP `neon()` helper in `lib/db.ts` for existing one-shot A1 queries. Do not silently convert unrelated chat/session persistence.

The FX reservation command contract is callback-driven: it must read authoritative state, make decisions, then conditionally write within one transaction. Therefore it requires an interactive transaction/connection.

Use `Pool` (or a dedicated `Client`) from the already-installed `@neondatabase/serverless` package over WebSockets for the FX adapter:

- `neon()` over HTTP remains appropriate for independent one-shot queries.
- HTTP `sql.transaction([...])` supports a predetermined, non-interactive transaction batch; it is not a substitute for the multi-step callback transaction required by the current orchestration.
- WebSocket `Pool`/`Client` provides node-postgres-compatible interactive transaction support.
- Keep the adapter in Node.js runtime only; do not import it from client components or Edge routes.
- Confirm the deployed Node.js runtime has a built-in WebSocket (Node 22+) or configure the documented WebSocket constructor for the actual runtime. Test the deployed runtime, not just local Node.
- Create and close request-scoped pools/connections safely where the host/runtime cannot retain connections across requests. Do not create unbounded pools per invocation.
- Use a pooled connection for normal application traffic when the Neon endpoint supports it. Use a direct connection for schema migration and administrative operations.

Official driver guidance: https://neon.com/docs/serverless/serverless-driver.md

## 3. Current infrastructure blockers

Do not attempt a production migration or claim an active adapter until all of these are resolved:

1. The `production` and `a1-fx-reservation-dev` branch records currently report `ready`, but an actual authenticated database connection and transaction probe have not yet been demonstrated.
2. The older `a1-auth-staging` and `a1-neon-persistence` branches remain archived and are not part of this implementation path.
3. The endpoint inventory previously reported `pooler_enabled: false`; recheck the selected endpoint's pooled-connection support before using a pooled URL.
4. Existing tables do not implement the FX persistence contract.
5. The repository contains no tracked FX schema migration system or FX migration history table in the inspected tree.

Do not unarchive, restore, create, or modify Neon branches as part of this documentation-only plan. Obtain explicit authorization for any infrastructure state change. Never copy connection strings, passwords, API keys, or other secrets into GitHub.

## 4. Target adapter architecture

Implement a dedicated module boundary, separate from `lib/db.ts`:

- `lib/math-foundation/adapters/neon/fx-reservation-adapter.mjs`: provider-specific callback implementations and transaction runner.
- `lib/math-foundation/adapters/neon/connection.mjs`: server-only pool lifecycle, environment validation, and connection limits.
- `db/migrations/`: reviewed, ordered SQL migrations for reservation, idempotency, paper-position linkage, risk-state serialization, and append-only audit records.
- `tests/integration/neon-fx-reservation/`: tests executed against a disposable Neon branch and actual PostgreSQL.

The adapter must satisfy the callback contract in `docs/fx-risk-reservation-adapter-contract.md` without changing the deterministic Math Foundation evaluators.

### Transaction boundary

For each command:

1. Derive tenant/account scope from trusted authenticated server context.
2. Acquire the account-scoped serialization boundary inside the database transaction.
3. Resolve the durable idempotency record and digest.
4. Load authoritative state and database time from the same transaction.
5. Run the existing pure Math Foundation command orchestration.
6. Perform only scoped conditional writes using expected versions.
7. Persist the complete idempotency outcome in the same transaction.
8. Commit before returning success; roll back on every failure.

Do not use process-local locks as a cross-instance correctness mechanism. Define and test one lock order shared by admission, consume, release, and expiry.

### Database constraints

The migration design must include:

- Tenant/account-scoped reservation identity and monotonic version.
- Durable unique idempotency key per tenant/account/operation, with canonical digest and replayable outcome.
- Unique paper position linkage to a consumed reservation.
- Exact decimal storage for authoritative monetary values (text/numeric with explicit scale policy; never float/double).
- Conditional state/version transitions and terminal-state constraints.
- A durable account-risk-state row or an equivalent serialization primitive.
- Database-generated timestamps and deterministic expiry selection.
- Append-only audit history with least-privilege grants.
- Indexes aligned to tenant/account scope, ACTIVE state, expiry deadline, and deterministic batch ordering.

The exact SQL, indexes, constraints, grants, and RLS policy must be reviewed against the chosen PostgreSQL isolation/locking strategy before migration approval.

## 5. Expiry scheduling decision

Do not add a process-local timer or an in-memory interval. It cannot guarantee execution across restarts or multiple app instances.

For the first implementation, separate scheduling from the transaction worker:

- Keep `runFxRiskReservationExpiryWorker` as the deterministic batch orchestrator.
- Invoke it from a durable external scheduler/queue or an explicitly deployed scheduled job.
- Give each logical batch a durable idempotency identity; reuse it on retries and advance it only after commit.
- Use leases only to reduce duplicate work. Database serialization, unique constraints, and conditional writes remain the correctness boundary.
- Expose metrics and alerting for expiry lag, retries, conflicts, and reconciliation failures.

The scheduler provider is not selected by this plan. Do not introduce a second infrastructure product until its operational need and cost are reviewed.

## 6. Required implementation sequence

1. **Infrastructure preflight (read-only):** confirm project/branch state, actual database connectivity, PostgreSQL version, database/role, connection method, grants, and backup/recovery settings.
2. **Development target:** use the already-created `a1-fx-reservation-dev` branch (`br-hidden-hall-b42clsp6`, currently `ready`) for experiments; do not use production. Do not create or restore another branch unless separately approved.
3. **Migration design:** write schema and migration tests; verify rollback and re-apply behavior on `a1-fx-reservation-dev`.
4. **Adapter implementation:** implement transaction runner and callbacks with strict scope enforcement and no external side effects.
5. **Provider conformance tests:** execute all 20 cases from the provider-neutral adapter contract against real PostgreSQL, including concurrent requests, commit-response loss, rollback, tenant isolation, and process restart.
6. **Operational recovery:** prove active-reservation reconstruction, paper-position reconciliation, quarantine, backup restore, and idempotent replay.
7. **Production preflight:** read-only inspection of schema prerequisites, migration history, data impact, grants, policies, constraints, and locks.
8. **Production migration:** one migration at a time, only after a separate explicit approval for that exact migration.
9. **Production verification:** verify database state and complete end-to-end command flows; CI green alone is insufficient.

## 7. Acceptance gates

The adapter is not complete until evidence demonstrates:

- Real transaction commit/rollback behavior under injected failures.
- Correct concurrent admission and all terminal-state race outcomes.
- Cross-tenant and cross-account read/write isolation.
- Stable idempotent replay after an unknown commit result.
- Exact decimal round trips and capacity calculations.
- Bounded, fair expiry processing across duplicate workers and restarts.
- Reconciliation and backup/restore correctness.
- No client-side database credentials or bypass path.
- No regression in existing A1 chat/session flows or offline-first Notes.

## 8. Explicit non-goals

This plan does not:

- Change or unarchive any Neon branch.
- Create/alter/drop any database table or run a migration.
- Add a live FX order/broker integration.
- Add a scheduler, queue, or background service.
- Change the existing chat/session database behavior.
- Modify Robot 3D rendering, body, eyes, ears, rotation, animation, or occlusion.
- Claim that FX reservation persistence is implemented or production-ready.

Until all acceptance gates pass, Math Foundation v1.50.0 remains provider-neutral orchestration, and Neon remains an inspected target rather than a proven FX persistence adapter.
