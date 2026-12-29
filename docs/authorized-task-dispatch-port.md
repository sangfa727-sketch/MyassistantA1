# Authorized Task Dispatch Port Contract

## Purpose

Provide a narrow provider-neutral boundary between the existing execution authorization gate and a task dispatch implementation. A dispatch is eligible only when the authorization gate allows the exact actor, tenant, task, capability, effect, resource and payload digest, and the matching task execution is already in the `running` state under a live worker lease.

## Contract

- Validate a versioned dispatcher with a `dispatch(request)` method without invoking it during validation.
- Re-evaluate the authorization input immediately before dispatch.
- Require the execution snapshot to be version 1, running, revisioned, attempt-bounded and bound to the same actor/tenant/task/capability/effect/resource/digest.
- Reject an expired worker lease before invoking the dispatcher.
- Freeze the dispatch request and nested resource/authorization snapshots.
- Invoke the dispatcher exactly once and validate its acknowledgement against execution ID and idempotency key.
- Propagate ambiguous adapter failures without automatic retry. Reconcile using the same execution ID and idempotency key before any retry.

## Safety boundary

This is a provider-neutral dispatch port contract, not a production worker or tool runtime. It does not create or transition execution records, persist dispatch state, authenticate workers, verify cryptographic identity, enforce resource ownership, guarantee durable idempotency, or guarantee exactly-once external effects. The dispatcher implementation must independently enforce server-side actor/tenant policy, current resource authorization, durable idempotency keyed to immutable payload digest, audit logging, and external-effect reconciliation. Authorization and approval must be rechecked immediately before the effect.

No database, schema, migration, RLS policy, production data, or external service is changed.

## Evaluation

Tests cover valid one-call dispatch, denied authorization, actor/tenant/task/capability/resource/digest substitution, non-running or expired executions, malformed dispatcher ports, prototype methods and `this` binding, immutable request snapshots, mismatched acknowledgements, hostile accessors, and ambiguous failure without retry.
