# External Effect Reconciliation Evidence Contract

## Purpose
Define a strict, provider-neutral envelope for one reconciliation observation about an external effect. The observation is bound to the exact task execution, actor, tenant, operation ID, payload digest, and idempotency key.

## Observation statuses
- `not_started`: the provider reports that the operation was never started.
- `not_accepted`: the provider reports that it did not accept the operation.
- `accepted`: the provider accepted the operation; this is not permission to dispatch again.
- `completed`: the provider reports completion; callers must reconcile the resulting business state.
- `unknown`: the provider cannot establish the outcome; callers must not retry.

The contract preserves the provider status verbatim. It never converts `accepted`, `completed`, or `unknown` into retry permission.

## Validation
`validateExternalEffectObservation(input, expected)` validates:
- Plain data objects only; unknown fields, symbols, accessors, and hostile prototypes are rejected without invoking getters.
- Exact execution, actor, tenant, operation, payload digest, and idempotency bindings.
- Explicit status, source identifier, evidence identifier, optional provider operation identifier.
- Strict UTC timestamps and bounded freshness (default five minutes; caller may lower it, never raise it).
- Observation time cannot be later than the checked time; checked time cannot be later than caller-supplied trusted `expected.now`.

The returned normalized observation is frozen. The caller supplies a trusted clock value; this module does not read ambient system time.

## Trust boundary and production limitations
This validates structure and binding, not truth or authenticity. It does not verify provider signatures, authenticate the adapter, prove that a source ID is allow-listed, or guarantee that the provider's report is correct. A production implementation must obtain evidence only from a server-side authenticated adapter, verify provider identity/signatures where supported, enforce source allow-lists, retain immutable audit provenance, and reconcile the business resource before any new dispatch.

The observation is not yet wired into task recovery. Integration must fail closed: only authenticated `not_started` or `not_accepted` evidence for the same operation may permit recovery; ambiguous or positive outcomes must block redispatch and enter reconciliation. No database schema, migration, RLS policy, production data, worker, or external provider is changed by this contract.
