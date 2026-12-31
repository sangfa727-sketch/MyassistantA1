# A1 Tenant and Accounting Book Domain Model Specification

Status: design proposal; not an approved physical schema.
Scope: define the domain boundary needed before implementing A1-owned tenant, accounting-book, and membership persistence.
Non-goals: database DDL/migrations, data backfill, Neon Auth configuration, runtime credentials, journal persistence changes, or enabling Accounting writes.

## 1. Evidence from the current codebase

- `lib/math-foundation/accounting.mjs` provides deterministic double-entry journal validation and ledger/trial-balance calculations. It does not define a tenant or book master.
- `lib/math-foundation/journal-lifecycle.mjs` replays journal lifecycle events in memory. Its comments explicitly leave durable append, locking, cross-process idempotency, authorization, and period controls to other layers.
- `lib/math-foundation/accounting-authorization.mjs` requires a server-verified principal and server-loaded membership containing `userId`, `tenantId`, `bookId`, `status`, and explicit `permissions`. It is a pure validator, not an identity provider or membership loader.
- `docs/accounting-auth-server-boundary.md` establishes that A1 owns tenant/book authorization and Managed Better Auth supplies identity/session only.
- `lib/db.ts` currently handles chat sessions/messages, not accounting tenant/book membership.

The current repository evidence does not establish a canonical Tenant Master, Accounting Book Master, or trusted membership persistence model. This is a scoped code audit, not proof that no related concept exists in every external system.

## 2. Domain boundary

Keep these concepts distinct:

1. **Authenticated User** — identity established by server-side session verification (Neon Managed Better Auth is the current intended identity provider).
2. **Tenant** — A1 authorization and data-isolation boundary representing a customer-owned business scope. Whether this is exactly one legal company, a group of companies, or another business unit remains a product decision.
3. **Accounting Book** — an accounting ledger boundary within a tenant. It owns its accounting configuration and journal namespace. Whether one tenant can own multiple books remains a product decision.
4. **Membership** — an explicit grant connecting one authenticated user to one tenant and one book, with active/suspended/revoked lifecycle and explicit permissions.
5. **Accounting Journal** — existing accounting domain records/calculations, later persisted under a trusted book scope. Never infer scope from client payload.

Neon Auth Organization/Member records are not a substitute for A1 Tenant, Book, or accounting permissions. No implicit mapping is proposed.

## 3. Conceptual relationships (cardinality intentionally unresolved)

```text
Authenticated User
       |
       | explicit A1 Membership grant
       v
    Tenant  -------- owns/contains --------> Accounting Book
       ^                                      |
       |                                      |
       +----------- Membership --------------+
                                              |
                                              v
                                      Journal / Ledger
```

The physical model must support a membership scoped to all three identifiers: authenticated user, tenant, and book. Do not implement a user-to-tenant-only grant and then assume it grants access to every book.

## 4. Proposed entity responsibilities

### Tenant
Candidate attributes (not final columns):
- stable immutable identifier
- human-readable legal/business name and optional display name
- lifecycle status (for example active/suspended/closed)
- creation/update timestamps
- optional external reference only if a real integration requires it

Tenant identity must be stable and must not be derived from a mutable name, slug, email domain, or Neon Auth organization ID.

### Accounting Book
Candidate attributes (not final columns):
- stable immutable identifier
- owning tenant identifier
- human-readable book name/code
- lifecycle status
- book-level accounting configuration reference/version
- creation/update timestamps

A book must have exactly one owning tenant unless a future, explicitly designed consolidation feature requires otherwise. Do not create cross-tenant shared books in this foundation.

### Membership
Required logical facts, consistent with the existing authorization contract:
- authenticated `userId`
- `tenantId`
- `bookId`
- membership `status`
- explicit `permissions`

The server must load membership by verified user ID plus requested tenant and book IDs. The caller may provide tenant/book selectors, but those selectors are untrusted and must never establish identity or authorization.

Membership grants must be deny-by-default. Unknown permission strings, missing membership, duplicate/ambiguous membership records, inactive status, or mismatched identifiers must fail closed.

## 5. Permission model boundary

The current pure contract supports these journal lifecycle actions:
- `create`
- `post`
- `void`
- `reverse`

Do not silently treat these as a complete application permission catalogue. Before expanding the catalogue, define separate permissions for read/list, reports, chart-of-accounts administration, period close/reopen, reconciliation, exports, and membership administration if those capabilities are in scope.

Do not infer permissions from labels such as owner, admin, accountant, or cashier. Roles may be used later as permission bundles only if the effective permissions are explicit, server-derived, versioned, and auditable.

## 6. Invariants required before physical schema design

1. Every book belongs to one tenant.
2. Every membership references one user, one tenant, and one book.
3. The membership's book must belong to the same tenant recorded on the membership.
4. User identity comes only from a verified server session.
5. Tenant/book selectors are untrusted request inputs until membership authorization succeeds.
6. All accounting reads and writes are scoped to the authorized book; tenant-only scoping is insufficient for book-isolated data.
7. A journal's tenant/book scope is immutable after creation.
8. Authorization is checked before returning idempotency results or disclosing whether a journal exists.
9. Missing or ambiguous records fail closed.
10. Tenant/book/membership changes require audit provenance and must not silently rewrite historical journal attribution.

## 7. Decisions required from product/business owner

These are deliberately unresolved; this proposal does not invent policy.

| Decision | Options / question | Why it matters |
|---|---|---|
| Tenant meaning | One legal company; a company group; another business boundary | Determines isolation and ownership |
| Tenant cardinality | One user can own/manage multiple tenants? | User onboarding and membership model |
| Book cardinality | One tenant has one book or multiple books? | Core relationship and uniqueness |
| Book purpose | Separate books by legal entity, branch, accounting basis, or purpose? | Prevents arbitrary book proliferation |
| Currency | One functional currency per book? Multi-currency transactions? | FX accounting and reporting correctness |
| Fiscal calendar | Calendar year or configurable fiscal year per book? | Period controls and reports |
| Book setup | Default chart of accounts template or user-defined chart? | Initialisation and migration |
| Membership lifecycle | Who invites, approves, suspends, restores, and revokes users? | Trusted administration and audit |
| Permission granularity | Current four journal actions only, or additional read/report/admin permissions? | Least privilege |
| Tenant lifecycle | What happens to books/data when tenant is suspended or closed? | Retention and legal controls |
| Identity migration | How are existing users linked if auth provider changes? | Avoid provider-coupled identifiers |

## 8. Security and operational constraints

- No client-supplied `actorId`, `userId`, membership object, role, or permissions may be trusted.
- Never use the anonymous chat session proof as an authenticated principal.
- Use server-only parameterized membership queries.
- Design tenant/book isolation for both application queries and database enforcement; evaluate RLS only with a trusted server-set scope and least-privilege runtime role.
- Avoid a permissive policy that trusts a caller-controlled session variable unless the connection/session boundary prevents callers from setting it.
- Enforce foreign keys and same-tenant book consistency at the database boundary, not only in application code.
- Use immutable identifiers; define deletion/retention policy before adding cascade deletes.
- Record actor, scope, action, reason, timestamp, and relevant before/after state for privileged membership and book changes.
- Keep identity-provider organization IDs separate from A1 tenant IDs unless an explicit, audited mapping is designed.

## 9. Delivery gates

1. Resolve the product decisions in Section 7.
2. Review and approve the logical model and lifecycle rules.
3. Produce an additive physical schema proposal with keys, constraints, indexes, RLS policies, grants, migration rollback/forward strategy, and data-retention behavior.
4. Perform read-only Dev preflight against the exact Neon project/branch/database.
5. Implement a trusted membership loader and authorization route guard with unit and integration tests.
6. Test cross-user, cross-tenant, cross-book, inactive membership, permission denial, concurrent changes, and query isolation against disposable Dev data.
7. Keep production writes disabled until a separate Production preflight and explicit approval.

## 10. Explicitly not done

- No DDL or migration is included in this document.
- No Neon schema/table/role/grant/policy has been changed.
- No tenant, book, membership, or test user data has been inserted.
- No Neon Auth settings, secrets, or deployment configuration have been changed.
- No Accounting write endpoint has been enabled.
