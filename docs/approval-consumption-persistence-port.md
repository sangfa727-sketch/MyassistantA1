# Durable Approval Consumption Persistence Port

## Purpose

Define a provider-neutral asynchronous persistence boundary for consuming one approval exactly once across concurrent workers. This is a port contract and result validator only; it is not a database adapter.

## Adapter interface

An adapter exposes an own data property `version: 1` and a `consumeApproval(request)` method (own method or class prototype method). The dispatcher validates the command with the existing deterministic approval-consumption contract, copies and freezes the request, invokes exactly one adapter operation, and validates the normalized response.

The request binds:
- approval ID and request ID;
- actor and tenant;
- task, capability, effect and exact resource;
- approval payload SHA-256 digest;
- expected approval revision;
- immutable operation ID;
- trusted UTC time supplied by the server.

The result reports one of:
- `consumed`: this operation atomically changed available → consumed;
- `duplicate`: this same operation and digest had already consumed the approval;
- `revision_conflict`: the stored revision differs from the requested revision;
- `replay_rejected`: the approval was consumed by another operation;
- `binding_mismatch`: actor, tenant, task, capability, effect, resource or digest differs;
- `approval_expired_or_not_yet_valid`: the first consume is outside the validity window;
- `not_found`: no approval exists in the requested tenant scope.

All non-`not_found` outcomes return the current validated record. The result validator checks response binding and checks that consumed/duplicate/replay/conflict states agree with the returned record. This is response-shape and contract validation, not independent proof of database state.

## Required atomic storage semantics

A production adapter must execute the following as one transaction or equivalent atomic database operation:

1. Derive authenticated actor and tenant from verified server-side identity; do not trust request actor/tenant as authority.
2. Select the approval using tenant ID and approval ID predicates.
3. For first consumption, require status = available, expected revision match, exact actor/tenant/task/capability/effect/resource/digest binding, and current trusted server time within the approval validity window.
4. Atomically update status to consumed, increment revision, and persist consumedAt, operationId and consumedPayloadDigest.
5. Enforce a tenant-scoped unique operation binding. Repeating the same operation ID + digest returns duplicate; a different operation attempting the same approval returns replay_rejected.
6. Reject operation ID reuse with a different payload digest.
7. Persist an immutable audit event and reconcile ambiguous commit outcomes by the same operation ID and digest.

The operation must be safe under simultaneous requests from separate workers/processes. An in-memory mutex or this JavaScript contract is not sufficient. Use least-privilege credentials and RLS or equivalent tenant isolation, with tenant predicates enforced in the mutation itself.

## Failure and retry policy

The port never retries. A timeout or connection loss may occur after commit; callers must reconcile using the same operation ID and digest before any further action. Never mint a new operation ID merely because the response was lost. External dispatch must remain separately idempotent and must not be inferred from successful approval consumption.

## Security boundary

This module does not authenticate identities, verify tokens, enforce RBAC/ABAC, own a database connection, guarantee transaction isolation, persist records, or provide distributed locking. It does not create schema, migrations, RLS policies, production data, or live database changes. A real adapter requires a separately reviewed implementation and integration tests against its actual database semantics.

## Evaluation

Tests cover adapter shape, immutable requests, class methods, consumed and duplicate results, stale revision, replay rejection, tenant/action binding, result substitution, missing records, accessor rejection, and ambiguous failure without automatic retry. CI and Security Audit must pass on the exact PR head before merge.
