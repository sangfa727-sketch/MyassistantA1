# Approval Evidence Consumption Contract

## Purpose

Model approval evidence as a single-use authorization resource. A valid approval may be consumed by one exact operation, bound to the approved actor, tenant, task, capability, effect, resource, and payload digest.

## Semantics

- Create an available consumption snapshot only from currently valid `approved` evidence.
- Consume with an expected revision and exact action binding.
- The first valid operation changes the snapshot to `consumed` and increments its revision.
- Repeating the same operation ID and payload digest returns `duplicate` without changing state, even with the original stale expected revision and after the approval expiry time; the already-committed result remains idempotently observable.
- Any different operation attempting to reuse consumed evidence is rejected as `replay_rejected`, including after expiry.
- Expiry gates only the initial transition from `available` to `consumed`; it does not invalidate a committed consumption record.
- Stale revisions, expired evidence, and cross-scope/action substitutions are rejected.

## Production boundary

This module is a deterministic state-transition contract only. It does not persist or authenticate approval records and cannot enforce single-use behavior across workers/processes by itself. A production adapter must atomically compare the expected revision, tenant/approval identity, status, and operation binding; enforce a tenant-scoped unique operation key; and durably audit consumption. Ambiguous writes must be reconciled using the same operation ID and payload digest. No database schema, migration, RLS policy, production data, or external effect is changed.

## Evaluation

Tests cover valid consumption, same-operation idempotency, cross-operation replay rejection, payload and scope substitution, stale revision, validity boundaries, accessor rejection, deterministic output, and input immutability.
