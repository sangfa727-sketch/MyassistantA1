# Authenticated Actor and Tenant Scope Contract

## Purpose

This foundation defines a deterministic boundary check connecting a verified actor identity, a trusted tenant-membership record, and an untrusted requested resource scope. It is designed to run before any tenant-scoped context, task, approval, or execution record is read or changed.

## Contract

- `validateTrustedActorIdentity` validates a server-verified identity claim envelope: issuer, audience, subject, tenant, session, token identifier, issue/authentication/expiry timestamps.
- `validateTenantMembership` validates a membership record obtained from a trusted server-side membership store.
- `validateRequestedActorScope` validates the actor, tenant, session, and resource identifiers supplied for the requested operation.
- `evaluateActorTenantScope` checks identity validity, actor-to-membership binding, tenant binding, active membership, membership validity window, and exact requested actor/tenant/session match.

The membership window uses an inclusive `validFrom` and exclusive `validUntil` boundary. Identity expiry is exclusive. Identity token validity is bounded to 24 hours.

## Security boundary — important

This is a pure validation/evaluation contract, not an authentication provider or authorization system.

- It does not verify JWT/JWS signatures, issuer trust, audience configuration, token revocation, session revocation, MFA, or credential strength.
- It does not establish that its identity input is authentic. A production adapter MUST obtain it only after cryptographic verification by a trusted authentication layer; never accept a browser-provided identity object as trusted.
- It does not query or prove the provenance of membership records. Production must load membership from a trusted server-side source using the verified subject and tenant.
- A matching scope does not authorize access to every resource. Resource ownership, capability policy, role/permission checks, approval evidence, and current execution policy remain separate mandatory checks.
- This change does not add database access, schema changes, RLS policies, API routes, session handling, or production writes.

## Required production integration

1. Verify the credential and issuer/audience/signature/expiry/revocation in a trusted server boundary.
2. Derive actor, tenant, and session from verified claims; ignore client-supplied identity fields.
3. Load active tenant membership server-side and bind it to the verified subject and tenant.
4. Evaluate the requested scope before every read or write.
5. Enforce tenant predicates and atomic revision/CAS checks in the same database transaction.
6. Recheck authorization and approval immediately before external or financial effects; record immutable audit evidence.

## Evaluation coverage

Tests cover matching scope, cross-tenant substitution, actor/session substitution, suspended/revoked membership, validity boundaries, malformed timestamps, unsupported fields, accessor rejection without getter invocation, Unicode identifiers, and forged client scope claims.
