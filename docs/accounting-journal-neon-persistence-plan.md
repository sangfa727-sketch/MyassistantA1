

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

A separate draft implementation PR (#135) now contains a provider-neutral canonical JSON and SHA-256 utility:
- stable object-key ordering and preserved array order;
- rejection of unsupported values, sparse arrays, accessors, symbols, cycles, exotic prototypes, and excessive nesting/size;
- domain-separated command request digests;
- domain-separated journal event hashes linked to the previous hash.

This is a serialization/hash primitive only. It does not provide authorization, durable idempotency, append transactions, or tamper-proof storage until integrated with a dedicated database contract and tested against independent canonicalization test vectors.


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

Implementation sequence after approval: identity provider adapter and verified principal; membership/permission service; authorization unit and integration tests; protected read-only book endpoint; protected journal command endpoint; dedicated Neon transaction adapter; disposable-branch Postgres tests for RLS isolation, concurrency, idempotency, append-only enforcement, hash continuity, rollback, and recovery. Production migration remains a separate read-only preflight plus explicit approval gate.

**Current decision:** provider, membership schema, and permission matrix remain unspecified. Therefore no authentication code, accounting API, Neon schema, RLS policy, or production data change is authorized by this plan.
