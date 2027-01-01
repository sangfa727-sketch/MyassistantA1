# Accounting Authentication Server Boundary

Status: implementation contract; Neon Managed Better Auth is provisioned on the Development branch `a1-fx-reservation-dev` (project `tiny-dream-67171265`, branch `br-hidden-hall-b42clsp6`, database `neondb`). The application SDK is not integrated: `@neon/auth` is absent from `package.json` and the lockfile. No Accounting membership schema, journal write API, or Production Auth configuration has been enabled.

## 1. Current verified application boundary

- The Next.js application currently uses an anonymous chat session.
- `a1_session_proof` is an HMAC proof bound to a session UUID. It is not a user identity and must never be accepted as an Accounting principal.
- `app/api/chat/route.ts` validates that proof before loading the chat session.
- `lib/db.ts` currently reads and writes only the existing chat/session tables.
- The pure `authorizeAccountingJournalAction` contract validates server-supplied principal, target, and membership records. It does not authenticate users or load memberships.

Accounting journal write endpoints must remain disabled until a real identity and trusted membership lookup exist.

## 2. Target request flow

1. A Next.js server route calls the Managed Better Auth server SDK's `auth.getSession()`.
2. Reject missing, expired, or invalid sessions. The principal ID comes only from the verified server session (for example, `session.user.id`); never from request JSON, query parameters, custom headers, or the anonymous chat cookie.
3. Validate requested tenant and accounting book identifiers as untrusted selectors.
4. Load active membership and explicit permissions from A1-owned authorization tables using a server-only database connection and parameterized SQL. Scope the lookup by verified user ID, tenant ID, and book ID.
5. Call `authorizeAccountingJournalAction` with the verified principal, requested target, and server-loaded membership.
6. Pass only the returned frozen `trustedScope` into `createAccountingJournalCommand`.
7. Pass the command to a dedicated Accounting persistence adapter. The adapter must authorize before returning any idempotency result, then resolve idempotency, allocate sequence, validate lifecycle transition, and append event/head/audit/idempotency records atomically.
8. Return a minimal response. Never expose database credentials, membership internals, or raw SQL errors.

Any missing identity, membership, permission, or persistence capability must fail closed. No anonymous fallback is permitted for Accounting writes.

## 3. Authentication integration

Use Neon Managed Better Auth only after the exact target Neon branch has been deliberately selected and its current Auth state has been read.

Expected Next.js integration shape, subject to installed SDK version verification:

- Install `@neon/auth` only after dependency/version review.
- Create one server auth instance with `createNeonAuth`, configured from server-only `NEON_AUTH_BASE_URL` and `NEON_AUTH_COOKIE_SECRET`.
- Expose the SDK handler from an App Router catch-all auth route.
- Use `auth.getSession()` in server-side handlers; do not treat client-side UI state as authentication.
- Keep the existing anonymous chat flow separate until a separately reviewed migration is designed. Do not reinterpret existing chat session cookies as logged-in sessions.
- Configure exact trusted application origins for the branch. Production email delivery and OAuth credentials require a separate readiness review.

SDK import paths and methods must be checked against the installed package version and current official Neon documentation during implementation; examples in this plan are not a substitute for compile-time verification.

## 4. A1 authorization data contract

A1 owns tenant and book authorization; Managed Better Auth supplies identity/session only.

The trusted membership lookup must return a server-derived record with at least:

- `userId`
- `tenantId`
- `bookId`
- `status` (only `active` is accepted)
- `permissions` (explicit lifecycle permissions: `create`, `post`, `void`, `reverse`)

Do not infer permissions from display role names. Membership must be scoped to all three verified keys. Do not accept membership or permission arrays from the client. The authorization table design and exact constraints/migrations require a separate additive schema proposal and preflight; this document intentionally defines no DDL.

## 5. Required security and correctness gates

- Authentication: unauthenticated, expired, revoked, malformed, and cross-user sessions are denied.
- Scope: tenant A/book A membership cannot access tenant B/book B or a different book in the same tenant.
- Permissions: each lifecycle action is checked independently; inactive and missing membership are denied.
- Input: hostile getters, symbols, unknown fields, malformed IDs, and client-supplied identity/membership are rejected without executing getters.
- Idempotency: authorization occurs before reading or returning an existing idempotency result; same key/same digest replays, same key/different digest conflicts.
- Persistence: event, stream head, idempotency record, and audit record commit atomically; concurrent sequence allocation and duplicate requests are tested against real PostgreSQL.
- Lifecycle: posted journals are immutable; corrections use a separately posted reversal; void is draft-only.
- Isolation: use a least-privilege runtime role; no browser-visible DB credentials; tenant/book filters are enforced in server-side queries and, where appropriate, database policies.
- Observability: audit actor and scope come from the verified session and server-side membership, never caller-provided fields.

## 6. Delivery sequence

1. The Development Neon Auth service has already been provisioned on the exact branch stated above; re-read its current settings before any config change.
2. Select and document a server runtime; GitHub Pages static export cannot execute Auth Route Handlers or server-side identity resolution.
3. Integrate the pinned SDK and sign-up/sign-in/session endpoints without changing the anonymous chat flow.
4. Add a Development-only test identity and prove sign-up, sign-in, sign-out, expired-session rejection, and server-side `getSession()`.
5. Design and review A1 tenant/book membership schema separately; do not query guessed table names or inspect internal `neon_auth` tables as an authorization substitute.
6. Implement the trusted membership loader and route guard with unit tests.
7. Implement the dedicated Accounting Neon transaction runner and persistence migration on a disposable branch; test PostgreSQL concurrency, idempotency, transaction rollback, append-only behavior, and restart replay.
8. Keep Production journal writes disabled until every gate above passes and the exact Production migration has passed read-only preflight and received explicit approval.

## 7. Explicit non-goals

This plan does not change Neon Auth settings, add users, configure SMTP/OAuth, change chat authentication, create authorization tables, create journal tables, run migrations, or enable Accounting writes. Production schema/data and Production Auth remain untouched.
