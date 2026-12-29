# Authorized Task Dispatch Port Contract

## Purpose

Provide a provider-neutral boundary between execution authorization, single-use approval consumption, and task dispatch. Dispatch is eligible only when the exact actor, tenant, task, capability, effect, resource, payload digest, and running execution lease all match.

## Dispatch sequence

1. Validate the dispatcher and immutable running execution snapshot.
2. Re-evaluate actor/tenant scope, capability policy, permission request, and approval evidence at the dispatch timestamp.
3. Bind the authorization decision to the execution actor, tenant, task, capability, effect, resource, and payload digest.
4. For `approved` actions, require the matching approval-consumption snapshot and an explicit caller-supplied expected revision. When an `approvalConsumptionAdapter` is supplied, validate it and atomically consume through the durable persistence port before dispatch; otherwise retain the existing in-memory contract for compatibility.
5. Consume the approval using `executionId` as the immutable `operationId`. Durable adapter outcomes `consumed` and same-operation `duplicate` may proceed; revision conflict, replay, binding mismatch, expiry, and missing records are blocked before dispatcher invocation. The adapter is called once and is never automatically retried.
6. Invoke the dispatcher once and validate its acknowledgement against execution ID and idempotency key.

For `not_required` approvals, no consumption snapshot is accepted or required.

## Retry and failure semantics

- Same execution ID + same payload digest is the only approval-consumption duplicate eligible for adapter reconciliation.
- A different execution ID cannot reuse the consumed approval.
- The dispatcher is never automatically retried.
- If dispatch throws after consumption, the error carries the immutable `approvalConsumption` result so the caller can reconcile/persist it. Any retry must use the same execution ID and idempotency key; the dispatcher must provide durable idempotency.
- With the durable adapter path, the adapter is responsible for the atomic compare-and-swap and durable idempotency guarantees documented by the persistence port. The legacy in-memory path remains process-local and cannot prevent cross-process races.

## Safety boundary

This is a deterministic dispatch integration contract, not a production authorization or worker runtime. The durable path delegates atomic persistence to a supplied adapter but does not itself authenticate identity or workers, prove resource ownership, enforce database tenant predicates, or guarantee exactly-once external effects. The legacy in-memory path does not persist consumption or provide cross-process single-use guarantees. Production integration must atomically consume the approval under tenant/approval identity and expected revision, enforce a tenant-scoped unique operation key bound to the payload digest, durably audit the result, and recheck current policy immediately before effects.

No database, schema, migration, RLS policy, production data, or external service is changed.

## Evaluation

Tests cover authorized one-call dispatch, durable consume-before-dispatch ordering, durable rejection and adapter failure blocking, same-operation durable duplicate, invalid adapter, legacy required/mismatched consumption evidence, exact execution binding, cross-execution replay rejection, stale revision, hostile accessors, read-only no-approval flow, invalid leases, denied authorization, ambiguous dispatcher failure with recovery evidence, and acknowledgement validation.
