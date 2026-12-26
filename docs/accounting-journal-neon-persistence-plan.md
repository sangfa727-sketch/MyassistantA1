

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
