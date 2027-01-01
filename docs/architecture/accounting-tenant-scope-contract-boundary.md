# Accounting and Work Assistant Tenant-Scope Contract Boundary

**Status:** documentation clarification; no runtime behavior or authorization policy is changed.
**Scope:** distinguish the generic Work Assistant actor/tenant scope contract from the Accounting user/tenant/book membership contract.

## 1. Why this distinction is required

A1 currently has two related but non-interchangeable contract families:

- `lib/work-assistant/actor-tenant-scope-contract.mjs` validates a trusted actor identity envelope containing one `tenantId`, a tenant membership record, and a requested actor/tenant/session/resource scope. It is a generic Work Assistant scope validator.
- `lib/math-foundation/accounting-authorization.mjs` and `lib/server/accounting-identity.mjs` authorize an Accounting lifecycle action using a server-verified user identity and a server-loaded membership scoped to `userId + tenantId + bookId`.

Both are pure contract layers. Neither authenticates a real user, proves membership provenance, queries a database, or independently enforces production authorization.

## 2. Accounting authoritative boundary

For Accounting journal actions, the authoritative application contract is:

1. Verify the authenticated user through the selected server-side identity provider.
2. Derive the internal A1 user ID only from that verified session.
3. Treat requested tenant and book identifiers as untrusted selectors.
4. Load an A1-owned membership record server-side using the verified user ID and requested tenant/book.
5. Validate active status and explicit action permission with `authorizeAccountingJournalAction`.
6. Pass only its returned trusted scope to the journal command and dedicated persistence boundary.

The membership scope is the triple `userId + tenantId + bookId`. A user-to-tenant grant alone must not imply access to every book in that tenant.

## 3. Cardinality and identity implications

The Accounting membership model must remain capable of expressing:

- one user with memberships in multiple tenants;
- one tenant containing multiple accounting books;
- one user with access to multiple books, with different permissions per book;
- different users having different permissions in the same book.

These are supported logical capabilities, not yet approved product defaults or physical-schema decisions. Tenant meaning (company, group, or another business boundary), cardinality rules, book purpose, and membership administration remain product decisions.

Do not add a tenant ID permanently to an authentication identity record as the sole source of authorization if that would prevent a user from selecting among multiple independently authorized tenants. The verified session establishes identity; A1 membership lookup establishes the requested Accounting scope.

## 4. Non-interchangeability rule

The generic Work Assistant actor/tenant contract may continue to protect Work Assistant resources under its own documented semantics. It must not be substituted for the Accounting user/tenant/book authorization check unless a future, reviewed adapter explicitly proves that it preserves:

- multi-tenant user membership;
- book-level isolation within a tenant;
- explicit Accounting lifecycle permissions;
- current membership status and revocation behavior;
- server-side provenance of identity and membership.

Likewise, Accounting membership must not be treated as blanket authorization for Work Assistant tasks, approvals, or external effects. Each domain must enforce its own resource and capability policy.

## 5. Security invariants

- Never accept user ID, actor ID, tenant membership, book membership, role, or permissions from browser input as trusted evidence.
- Never treat the anonymous chat HMAC cookie as an authenticated principal.
- Authenticate and authorize before disclosing resource existence or returning an idempotency replay result.
- Fail closed on missing, inactive, ambiguous, stale, or mismatched membership.
- Enforce tenant/book ownership consistency in the persistence layer as well as in application validation.
- Keep provider subject IDs separate from internal A1 user IDs and A1 tenant/book IDs.
- Recheck authorization immediately before sensitive execution and inside the relevant transaction where state can race.

## 6. Explicit non-goals

This clarification does not:

- choose whether a Tenant represents one company or a business group;
- approve tenant or book cardinality defaults;
- define the physical membership schema or permission catalogue;
- change either contract implementation or its tests;
- integrate the Neon Auth SDK or add API routes;
- change Neon schema, data, roles, grants, RLS, Auth settings, credentials, or secrets;
- enable Accounting writes or change Production;
- select a hosting provider or deployment target.

## 7. Required gates before implementation

1. Approve Tenant meaning and user/tenant/book cardinality.
2. Approve membership lifecycle and the complete permission catalogue.
3. Produce an additive physical schema proposal with same-tenant book consistency constraints.
4. Implement a trusted membership repository using the verified session subject mapping.
5. Test multi-tenant selection, same-tenant cross-book denial, permission separation, membership revocation, concurrent membership changes, and idempotency disclosure boundaries against disposable PostgreSQL.
6. Keep Production changes behind a separate exact-target preflight and explicit approval.
