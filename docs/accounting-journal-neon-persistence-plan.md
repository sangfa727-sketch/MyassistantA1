# A1 Accounting Journal — Neon Persistence Architecture Plan

**Status:** design only; not an implementation authorization.  
**Last reviewed:** 2026-12-27.

## 1. Objective and non-goals

Define a durable, tenant- and accounting-book-scoped, append-only journal event store for Assistant A1. The design must preserve the existing deterministic accounting calculation foundation and journal lifecycle rules while adding atomic persistence, idempotency, auditability, and recoverability.

This plan does not authorize production schema changes, data writes, API exposure, credentials changes, or changes to existing chat/session or FX persistence. It does not modify Robot rendering or animation.

## 2. Verified current-state constraints

Read-only production inspection recorded the following:
- Neon project: **MyassistantA1 backend** (`tiny-dream-67171265`).
- Production branch: **production** (`br-damp-frost-b4cx7a7n`), default and ready.
- PostgreSQL version: **18.7**.
- Public schema currently contains exactly `a1_messages` and `a1_sessions`; no accounting journal/ledger tables were found.
- No migration-history table was found in the inspected public schema.
- Neither existing chat table has RLS enabled or forced; no policies were found.
- The existing public trigger is `trg_a1_touch_session` on `a1_messages`.
- Existing table grants were held by `neondb_owner`.

Repository review found that `lib/db.ts` is a chat/session persistence adapter and must not be reused as the accounting transaction runner. The existing FX Neon transaction path is FX-specific and must not be reused unchanged. Do not alter the chat/session tables as part of this work.

These are a point-in-time read-only observations, not a guarantee that the production database has not changed since inspection. Repeat preflight before any future migration.

## 3. Proposed logical data model

The following are logical entities, not approved SQL or finalized physical schemas:

- **journal_streams:** one stream per tenant + accounting book; stores stream identity, current sequence/head hash, lifecycle status, and timestamps.
- **journal_events:** immutable ordered event records; unique stream sequence and event ID; event type, canonical payload, actor, server timestamp, previous hash, and event hash.
- **journal_idempotency:** scoped idempotency key and canonical command digest mapped to the committed result/event; unique within tenant + book + command scope.
- **journal_audit:** append-only security/audit evidence for command attempts and outcomes, with trusted actor/scope and correlation ID. Sensitive payloads should be minimized.

Required constraints include tenant/book ownership consistency, unique event IDs, unique sequence per stream, unique scoped idempotency keys, valid event types, and foreign keys that prevent cross-tenant/book references. Exact keys, indexes, retention, partitioning, and payload versioning require detailed schema review before migration.

## 4. Atomic append transaction contract

A dedicated Accounting persistence adapter must perform the following in one database transaction:

1. Accept a server-verified principal and trusted tenant/book/actor scope; reject client-supplied scope as authority.
2. Authorize the requested command and book before reading or returning any idempotency result.
3. Acquire a scoped stream lock (or equivalent concurrency-safe serialization mechanism).
4. Resolve the scoped idempotency key. If already committed with the same digest, return the original result; if the digest differs, reject key reuse.
5. Allocate the next sequence and server event ID/time only after authorization and idempotency resolution.
6. Validate the command against the current journal lifecycle state.
7. Canonicalize the event, calculate the domain-separated hash linked to the prior stream hash, and insert the immutable event.
8. Update the stream head, persist the idempotency result, and append audit evidence.
9. Commit all writes atomically; any failure rolls back the event, head, idempotency record, and audit record together.

Use bounded retries for serialization/deadlock conflicts. Retry only the whole transaction with the same idempotency key and digest. Never allocate sequence numbers outside the transaction or trust client timestamps, event IDs, actor IDs, or hash values.

## 5. Integrity, security, and operational controls

- Use a dedicated Accounting adapter and least-privilege runtime database role; do not expose owner credentials to the browser.
- Enable and **force** RLS on accounting tables, with tenant/book policies based on trusted transaction-local context established only by the server-side transaction.
- Ensure clients cannot set or override trusted tenant/book context directly. RLS is defense in depth and does not replace application authorization.
- Enforce append-only behavior through database privileges and defensive triggers/constraints; corrections use compensating reversal events rather than update/delete of posted history.
- Hash-chain verification must detect altered, missing, reordered, or forked events. Hashes alone are not tamper-proof if a privileged actor can rewrite the entire chain; protect backups, roles, and audit evidence separately.
- Define backup/PITR, restore drills, retention, key rotation, observability, alerting, and incident recovery before production launch.
- Use bounded payload sizes and strict schema/version validation. Avoid logging secrets or unnecessary financial/customer data.
- Browser cookie authentication must include CSRF and origin protections; rate limiting must be suitable for multi-instance deployment rather than relying solely on process-local memory.

## 6. Implementation and verification gates

Recommended order:
1. Finalize identity provider, principal, tenant/book membership, and permission contract.
2. Define provider-neutral append command/event interfaces and canonicalization test vectors.
3. Build a dedicated Neon transaction runner and persistence adapter.
4. Create an additive migration and test it only on a disposable Neon branch or isolated PostgreSQL instance.
5. Verify real-Postgres RLS isolation, unauthorized cross-tenant/book access, concurrent sequence allocation, duplicate idempotency, digest mismatch, append-only enforcement, hash continuity, rollback, restart/replay, and backup recovery.
6. Add protected APIs only after authentication and membership authorization are implemented and independently tested.
7. Run a fresh read-only Production preflight; present exact migration SQL, impact, rollback/forward-recovery plan, and verification evidence.
8. Apply one production migration only after explicit approval for that exact migration.

Do not bulk-apply migrations. Do not make production changes as part of a documentation or code-foundation PR.

## 7. Authentication and authorization contract audit (2026-12-27)

A read-only source audit of the current `main` branch inspected:
- `app/api/chat/route.ts`
- `app/api/tasks/plan/route.ts`
- `lib/db.ts`
- `lib/session-cookie.mjs`
- `tests/session-cookie.test.mjs`
- the repository's recursive Git tree.

Verified findings:
- The chat API creates anonymous sessions and validates an HMAC-signed, HttpOnly session cookie bound to a session UUID.
- `lib/db.ts` persists only `a1_sessions` and `a1_messages` through `DATABASE_URL`.
- No user identity, organization/tenant membership, accounting-book membership, role/permission lookup, or authenticated authorization guard was found in the inspected repository tree.
- The task-planning API has rate limiting but no authenticated user/book authorization layer.
- Therefore, the current chat-session cookie is not an authenticated principal and cannot safely supply tenant/book/actor scope for accounting writes.

**Implementation gate:** do not implement a production-facing accounting append API, tenant/book RLS context setter, or persistent Neon adapter until A1's intended identity provider and membership/role model are explicitly designed and implemented. Do not equate possession of a session UUID or HMAC cookie with authorization to access an accounting book.

## 8. Canonicalization implementation progress

Merged PR #135 provides provider-neutral canonical JSON and SHA-256 primitives:
- stable object-key ordering and preserved array order;
- rejection of unsupported values, sparse arrays, accessors, symbols, cycles, exotic prototypes, and excessive nesting/size;
- domain-separated command request digests;
- domain-separated journal event hashes linked to the previous hash.

This is a serialization/hash primitive only. It does not provide authorization, durable idempotency, atomic append transactions, or tamper-proof storage until integrated with a dedicated database contract and tested against independent canonicalization test vectors.

## 9. Required identity and authorization contract (design gate)

No identity provider or tenant/book membership model is selected by this document. The implementation must not infer one from the anonymous A1 chat session. Before a production accounting write endpoint is built, the product owner must choose and approve the identity provider and account lifecycle.

The server-side authorization contract must produce an immutable trusted principal from a verified authentication result, then authorize the requested scope on every command:

- **Principal:** stable provider subject mapped to an internal A1 user ID; authentication issuer/audience and token/session expiry validated server-side.
- **Tenant membership:** active membership connecting the internal user to the requested tenant, with membership status checked at request time or through a revocation-safe cache.
- **Book membership:** explicit active membership or delegated access to the requested accounting book, scoped to the same tenant.
- **Permission:** role/permission check for the exact command (create, post, void, reverse); posting and reversal must not be implied by read/create access.
- **Trusted scope:** tenant ID, book ID, and actor ID are derived only from verified server-side records. Client-supplied scope fields are selectors at most and never authority.
- **Idempotency:** authenticate and authorize before looking up or returning an idempotency result, preventing cross-user result disclosure.
- **Database boundary:** the dedicated persistence transaction receives trusted scope only; tenant/book context is transaction-local, parameterized, and cannot be set by an untrusted client. RLS is defense in depth, not a substitute for application authorization.
- **Audit:** record the verified actor, tenant, book, command, outcome, and correlation ID in the same atomic append transaction; never trust actor metadata from the request body.

## 10. Authentication decision checklist and implementation order

Do not start a provider-specific integration until these decisions are recorded:

1. Identity provider and supported login methods, account recovery, MFA policy, and session/token revocation behavior.
2. Internal user identifier and verified provider-subject mapping, including account linking and duplicate-account handling.
3. Tenant creation/invitation lifecycle and membership suspension/removal semantics.
4. Accounting-book creation, tenant ownership, user/book membership, and delegated access rules.
5. Permission matrix for journal create, post, void, reverse, read, export, and administration.
6. Whether a trusted server-side session or validated access token is the API credential; browser cookie flows must include CSRF/origin protections.
7. Runtime database role, RLS policy model, and safe transaction-local scope propagation.

**Current decision:** provider, membership schema, and permission matrix remain unspecified. Therefore no authentication code, accounting API, Neon schema, RLS policy, or production data change is authorized by this plan.

## 11. Identity provider evaluation (research snapshot: 2026-12-27)

The repository currently has no confirmed identity provider integration. The following options were evaluated against A1's TypeScript/Next.js application, Neon Postgres ownership, multi-tenant accounting requirements, and future self-host portability:

| Option | Strengths | Trade-offs for A1 |
| --- | --- | --- |
| **Better Auth** | Open-source TypeScript authentication library; runs inside the application; supports Postgres-backed users/sessions and an Organization plugin with configurable roles/permissions. | A1 owns deployment, schema migrations, email delivery, abuse controls, recovery/MFA configuration, and security maintenance. Organization roles do not replace A1's accounting-book-specific authorization. |
| **Auth.js** | Framework-oriented, provider-flexible; supports JWT or database sessions and adapters including Postgres/Neon. | A1 must design and maintain organization/tenant membership, invitations, role/permission checks, account lifecycle, and most user-management workflows. |
| **Clerk** | Managed authentication and prebuilt Next.js UI; Organizations, memberships, roles, and custom permissions; documented Neon integration. | Adds a hosted identity-service dependency and vendor-specific user/organization identifiers. A1 must still enforce book-level authorization in its own database and plan for provider outage, export, and migration. |

### Provisional architecture recommendation (not a provider selection)

For A1's stated portability and Neon-backed ownership goals, **Better Auth is the leading self-hosted candidate**, subject to a proof-of-concept and explicit product-owner approval. Keep the internal authorization model provider-neutral:

- Map the external provider subject to an immutable internal users.id; do not use provider user IDs as accounting tenant/book keys.
- Keep tenants, tenant_memberships, accounting_books, book_memberships, and command-level permissions under A1's own domain model.
- Treat the identity provider's organization/role claims as identity or coarse-grained membership hints only. Resolve authoritative tenant/book membership and exact command permission from A1 server-side records for every protected request.
- Use database-backed, revocable sessions for browser-based accounting operations unless a documented threat/performance review justifies another strategy. Keep cookies HttpOnly, Secure, SameSite, and add CSRF/origin validation for state-changing requests.
- Do not let the auth library's schema migration run against Production. Generate and review additive SQL, test it on a disposable Neon branch, and preflight each Production migration separately.

Clerk remains a valid alternative if managed authentication and prebuilt organization administration outweigh self-host portability. Auth.js remains valid if A1 prefers assembling and owning the entire identity lifecycle. No vendor or library has been selected or installed by this document.

### Hosting prerequisite

Authentication and protected Route Handlers require a trusted server runtime. GitHub Pages is static hosting and cannot execute Next.js server Route Handlers. Before implementing authentication, confirm the intended production server host/runtime and secret-management path; do not make a client-side-only login screen or expose Neon credentials to the browser as a substitute.

### Primary documentation reviewed

- Better Auth Organization plugin: https://www.better-auth.com/docs/plugins/organization
- Auth.js adapters and session strategies: https://authjs.dev/reference/core/adapters and https://authjs.dev/concepts/session-strategies
- Clerk Organizations and roles: https://clerk.com/docs/guides/organizations/overview and https://clerk.com/docs/guides/organizations/control-access/roles-and-permissions
- Clerk + Neon integration: https://clerk.com/docs/guides/development/integrations/databases/neon
- Neon comparison of Auth.js and Better Auth: https://neon.com/guides/nextauth-neon-auth-better-auth-postgres

## 12. Outstanding product decisions

The product owner must explicitly decide:

1. Whether to adopt Better Auth (recommended candidate), Auth.js, or Clerk.
2. Whether the production server runtime will be a portable Node.js host connected to Neon, rather than GitHub Pages alone.
3. Which login methods are required initially (email/password, email verification, Google OAuth, passkeys, MFA), and the account recovery policy.
4. Whether one user can belong to multiple tenants and multiple books, and whether a tenant can contain multiple accounting books.

Until these decisions are approved, no provider-specific package, auth schema migration, API guard, Neon RLS policy, or Production data change is authorized.
