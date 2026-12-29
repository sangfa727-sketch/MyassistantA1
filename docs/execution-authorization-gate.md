# Execution Authorization Gate Contract

## Purpose

Compose the existing actor/tenant scope, capability catalog, and permission/approval evidence contracts into one deterministic pre-dispatch decision. The gate prevents a task runner from treating an intent match, enabled capability, or approval record in isolation as sufficient authority.

## Decision sequence

1. Validate the versioned input and action envelope; reject unknown fields and accessors.
2. Resolve the exact capability ID from a validated catalog; require it to be enabled and its effect to match the proposed action.
3. Evaluate the authenticated actor, active tenant membership, session, and requested resource scope using the existing scope contract.
4. Require the action resource to equal the scoped resource.
5. Bind the permission request to the same actor, tenant, task, capability, effect, approval level, resource, and SHA-256 payload digest.
6. Evaluate approval evidence at the supplied trusted time. Only `approved` or `not_required` can authorize.

The result is a deterministic allow/deny snapshot with explicit block reasons. It does not execute, persist, dispatch, or retry an action.

## Security boundary

- Identity and membership inputs must come from trusted server-side verification and lookup; this module does not verify tokens, issuer signatures, sessions, revocation, MFA, or membership provenance.
- Catalog `enabled` is an availability flag, not authorization by itself.
- A matching decision does not prove resource ownership or database isolation.
- Production must recheck current membership, resource-level policy, capability policy, approval validity, payload digest, and tenant predicates immediately before the effect.
- Elevated approver identity must be authenticated and distinct; this contract only compares identifiers.
- Approval evidence must be immutable and replay-resistant in durable storage.
- No database, schema, migration, RLS policy, production data, or external service is changed.

## Evaluation

Tests cover valid binding, cross-tenant and inactive-membership denial, disabled/missing/effect-mismatched capabilities, resource/task/payload substitution, missing/denied/expired/self-approved evidence, read-only no-approval flow, malformed/accessor input, deterministic output, and input immutability.
