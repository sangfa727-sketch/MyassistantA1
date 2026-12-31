# Neon External-Effect Evidence Ledger Adapter

**Status:** Concrete adapter and migration source added; database migration and live Neon adapter activation are not applied or enabled by this PR.

## Scope

This change implements the provider-specific persistence adapter for the existing provider-neutral `appendAuthenticatedExternalEffectEvidence` port.

- PostgreSQL table stores the complete observation and Ed25519 verification provenance.
- Composite primary key `(tenant_id, evidence_key)` provides the durable identity uniqueness boundary.
- A single append transaction uses `INSERT ... ON CONFLICT DO NOTHING`, then reads the existing row to distinguish an exact duplicate from conflicting reuse.
- Exact duplicates return `duplicate`; conflicting reuse returns `replay_rejected` with no record.
- Update/delete are rejected by a database trigger; the runtime role receives only explicit SELECT/INSERT grants from a separate DBA provisioning step.
- Forced tenant-scoped RLS is checked at runtime. The adapter rejects superuser/BYPASSRLS roles, missing forced RLS, or any extra permissive policy.
- The tenant is set transaction-locally from a required trusted server-side scope resolver. It must not be derived from request JSON.
- The adapter does not retry. If the COMMIT response is lost, the caller must reconcile by submitting the exact same evidence identity again.

## Required deployment configuration

The server-only module reads `A1_EXTERNAL_EFFECT_EVIDENCE_DATABASE_URL` by default. It must point to a dedicated least-privilege PostgreSQL runtime role, not the database owner, superuser, or a BYPASSRLS role.

The application must inject `resolveTrustedScope` from its authenticated server request/session context. It must return the trusted `actorId` and `tenantId`; the adapter compares both with the signed evidence request before opening a database connection.

After the migration is applied in a separately approved development database, a DBA must grant only the required privileges to the selected runtime role, for example:

```sql
GRANT SELECT, INSERT
ON TABLE public.work_assistant_external_effect_evidence
TO a1_work_assistant_evidence_runtime;
```

Do not grant UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, ownership, superuser, or BYPASSRLS. The role name above is illustrative and must be replaced with the actual provisioned role. No role, password, grant, or connection string is created by this PR.

The migration explicitly removes all non-owner table ACL grants from the new ledger table before any dedicated runtime grant is provisioned. This is required because database-level `ALTER DEFAULT PRIVILEGES` may automatically grant broad rights to roles such as an existing application runtime role. It does not modify those default privileges globally or alter grants on other tables.

## Migration and environment gates

1. Review the migration SQL and role/grant plan.
2. Run a read-only preflight against the existing development branch.
3. Obtain explicit approval before applying this migration to any Neon branch, including development.
4. Apply to a disposable development branch first, then verify table constraints, trigger, RLS policy, grants, and rollback behavior.
5. Run live integration tests for concurrent exact replay, conflicting identity reuse, cross-tenant isolation, transaction rollback, and lost-COMMIT-response recovery.
6. Only after development evidence passes, perform a separate read-only production preflight and obtain a new explicit approval for the exact production migration.

This PR does not execute SQL against Neon, alter the existing `a1_sessions` / `a1_messages` tables, change chat/session persistence, or touch production data.

## Security and correctness boundaries

- The evidence key is recomputed from tenant, execution, operation, source, and evidence IDs before persistence.
- The database unique constraint is the cross-process race boundary; process-local locks are not used.
- The adapter verifies its connected database role, rejects direct or inherited table-owner membership, requires SELECT/INSERT only (no UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER), rejects public-schema CREATE privilege, and checks the complete permissive RLS policy set before every append transaction.
- The application-supplied trusted scope callback is a required trust boundary. PostgreSQL custom GUC RLS is not a substitute for authenticating the caller; the adapter must remain server-only and the DB role must not be exposed to clients.
- Append-only trigger protection does not prevent a database owner/superuser from altering the schema or disabling triggers. Restrict ownership and administrative credentials operationally.
- The adapter stores signed observation and provenance data; it does not re-verify Ed25519 signatures. Only pass it results from the existing authenticated evidence adapter.
- A signed provider assertion is not proof of business truth. Provider allow-list lifecycle, key rotation/revocation, source availability, and provider-specific reconciliation remain separate controls.
- Durable storage does not create exactly-once external effects. It only makes evidence append/replay behavior durable and tenant-scoped.

## Verification included

The unit suite covers append, exact duplicate, altered persisted provenance, trusted actor/tenant mismatch, broad permissive RLS rejection, unsafe DB role rejection, and ambiguous COMMIT response without automatic retry.

The suite uses a fake PostgreSQL pool. It does not replace live PostgreSQL integration tests or prove Neon transaction behavior, grants, RLS enforcement, or concurrent cross-process uniqueness.

## Manual DBA runtime-role provisioning

A reviewed DBA-only script is available at
`db/admin/provision-work-assistant-evidence-runtime.sql`. It is deliberately
outside `db/migrations` and is not run by application startup or CI.

Run it only after the ledger migration has been separately approved and applied
to the intended development branch. The script creates or validates the
dedicated `a1_work_assistant_evidence_runtime` login role and rejects unsafe
role attributes. Neon automatically creates one managed membership edge in
which the current database owner is a member of the new runtime role with
`ADMIN OPTION`; the script accepts only that exact edge, and only when the
owner has neither inherited runtime privileges nor `SET ROLE` capability.
Every other inbound or outbound membership fails closed. This treats the
database owner as a trusted DBA boundary; that owner can administer grants
and must never be used as the application connection identity. The script
confirms the ledger table is owned by another role and has forced RLS, then
grants database CONNECT, schema USAGE, and table SELECT/INSERT only. It
revokes that role's existing table ACL first and fails closed if the resulting
effective privileges are broader than SELECT/INSERT.

The script does not set or rotate a password. A DBA must configure the login
credential using the approved Neon/secret-management workflow and store the
connection string only in the server-side secret store used for
`A1_EXTERNAL_EFFECT_EVIDENCE_DATABASE_URL`. Do not commit credentials, expose
the URL to clients, or reuse the broad `a1_fx_runtime_dev` role.

This provisioning script is not permission to apply the migration or create a
role in Neon. The exact target branch, migration, and any role/grant execution
still require separate explicit approval. Live PostgreSQL/Neon verification
remains mandatory after provisioning.
