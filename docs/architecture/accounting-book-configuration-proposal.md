# A1 Accounting Book Configuration and Period-Control Proposal

Status: design proposal only; no product policy or physical schema is approved.
Scope: identify configuration and period-control contracts required before Accounting persistence is enabled.
Non-goals: DDL/migrations, data changes, tenant/book cardinality decisions, currency-policy approval, journal persistence, posting endpoints, auth configuration, secrets, or deployment.

## 1. Current code evidence

The current Accounting foundation provides exact decimal arithmetic, balanced double-entry journal validation, account types and normal-balance behavior, General Ledger and Trial Balance calculations, deterministic journal lifecycle replay, and provider-neutral journal command envelopes with tenant/book scope and idempotency digest.

The current journal entry contract contains entryId, date, description, and lines. Journal lines carry accountCode, accountName, accountType, debit, and credit. It does not bind an entry to a currency, book configuration version, fiscal period, or persisted Chart of Accounts record.

The lifecycle replay is in-memory. Its documented non-goals include durable append, locking, cross-process idempotency, authorization, and period controls.

## 2. Proposed Book configuration boundary

An Accounting Book should own a versioned configuration snapshot. Candidate concerns:
- Functional/reporting currency (one primary currency for the book).
- Supported transaction currencies and FX conversion policy, if multi-currency is enabled.
- Fiscal calendar definition and effective dates.
- Time-zone policy for business dates and period boundaries.
- Chart-of-accounts identity and version.
- Amount precision and rounding policy, derived from explicit currency/accounting rules rather than JavaScript floating-point defaults.
- Configuration status and audit provenance.

These are candidate responsibilities, not final columns or defaults. Configuration changes must be versioned and effective-dated; historical posted journals must retain the configuration context under which they were accepted.

## 3. Currency invariants requiring approval

1. A book must have an explicitly declared functional currency before its first posting.
2. Functional currency must not be silently changed after posted activity exists. Any conversion/re-denomination requires a separately designed, auditable process.
3. If foreign-currency transactions are supported, preserve transaction currency and amount, functional-currency amount, exchange rate, rate source, rate timestamp/date, and rounding result as distinct facts.
4. Do not infer an exchange rate from a live market quote at report time; posted accounting values must be reproducible.
5. Currency precision and rounding must be deterministic and covered by decimal-based tests.
6. Reports must distinguish transaction-currency totals from functional-currency totals.

Open decisions: whether multi-currency is enabled in the first release; allowed currencies; rate source and override authority; realized/unrealized FX treatment; rounding and residual-account policy.

## 4. Fiscal calendar and accounting period boundary

Candidate period lifecycle:
- open: normal journal creation and posting allowed subject to permission.
- soft_closed: normal posting blocked or restricted; authorized adjustment workflow may remain available.
- closed: posting blocked; reopening requires elevated, audited approval.

This lifecycle is a proposal only. Exact states and permissions need accounting-owner approval.

Required invariants:
- Every journal has an accounting date and is assigned to exactly one book period by the server.
- Period boundaries are calculated from the book's effective fiscal calendar and time-zone policy, not browser locale.
- A client-supplied period ID cannot override the server's date-to-period mapping.
- Posting must re-check period state inside the same database transaction that appends the journal event.
- Concurrent close and post operations must serialize or use a proven compare-and-swap/locking strategy; a preflight-only check is insufficient.
- Backdated entries into closed periods are denied unless a separately approved adjustment/reopen policy applies.
- Event occurredAt and accounting date remain distinct: one is an instant, the other is a business accounting date.

Open decisions: fiscal year start; monthly/quarterly/annual periods; whether adjustment periods exist; soft-close semantics; reopening authority; backdating policy; treatment of late-arriving source documents.

## 5. Chart of Accounts boundary

The current pure journal validator accepts account code, name, and type on each line. Before durable posting, a trusted book-scoped Chart of Accounts must validate:
- account exists and is active for the target book;
- account code is unique within the book and stable;
- account type and normal balance are controlled by the account master;
- posting is blocked to header/group/disabled accounts;
- historical account labels and classification changes remain auditable;
- account mappings and template changes are versioned.

Journal payload values must not be treated as authority for account metadata. The server should resolve account metadata from the authorized book's chart and validate submitted account identifiers.

Open decisions: default templates, localized account names, custom accounts, subaccounts, segment dimensions, and migration from any existing chart.

## 6. Posting transaction requirements

A durable posting operation must atomically:
1. Verify authenticated principal and active book membership.
2. Verify explicit post permission.
3. Resolve and validate book configuration and Chart of Accounts.
4. Resolve the accounting period from the accounting date and verify its state.
5. Validate balanced amounts using deterministic decimal arithmetic.
6. Resolve idempotency only after authorization and scope validation.
7. Append immutable journal event(s), update stream/head/sequence, persist idempotency evidence, and write audit provenance in one transaction.

If any step fails, no partial posting state may remain. Period state must be checked within the write transaction to prevent a close/post race.

## 7. Security and audit constraints

- Tenant and book identifiers are untrusted selectors until verified membership succeeds.
- The authenticated user ID comes only from a verified server session.
- Book configuration and period reads are server-side and book-scoped.
- No client-supplied account metadata, period state, exchange rate, actor ID, or permissions may be trusted.
- Configuration changes, period close/reopen, account changes, and FX overrides require actor, scope, reason, timestamp, and before/after provenance.
- Database constraints and transaction isolation must enforce critical invariants; application checks alone are insufficient.
- No permissive RLS policy may trust a caller-controlled session variable without a trusted connection/session boundary.

## 8. Recommended delivery sequence

1. Resolve Tenant and Book cardinality and ownership decisions in the existing tenant/book proposal.
2. Approve book currency and fiscal calendar policy with explicit first-release scope.
3. Approve Chart of Accounts ownership, template, and versioning rules.
4. Convert this logical proposal into an additive physical schema proposal with keys, constraints, indexes, RLS, grants, transaction/locking design, and rollback strategy.
5. Perform read-only preflight on the exact disposable Neon Dev branch.
6. Implement pure validators and evaluation cases before enabling persistence.
7. Implement trusted server loaders and transaction-bound posting only after schema, identity, membership, and permission gates pass.
8. Keep Production writes disabled until separate preflight and explicit approval.

## 9. Explicitly not done

- No Tenant/Book/Chart/Period schema or migration has been created.
- No database schema, data, role, grant, RLS policy, or sequence has been changed.
- No journal posting or Accounting write endpoint has been enabled.
- No currency, fiscal calendar, FX, or period-close policy has been selected.
- No Neon Auth configuration, credentials, secrets, or deployment has been changed.
