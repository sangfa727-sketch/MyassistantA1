# Durable Execution Coordinator Contract

## Purpose
`coordinateDurableExecution` composes existing A1 contracts for one already-running task:
1. Evaluate actor/tenant/capability/permission/approval authorization before persistence writes.
2. Persist a worker-lease heartbeat through the task-execution CAS port.
3. Re-evaluate authorization inside the authorized dispatch port at the same trusted timestamp.
4. Consume required approval through the optional durable approval adapter.
5. Attempt dispatch once and validate the dispatcher acknowledgement.

## Required invariants
- Execution identity, tenant, task, capability, effect, resource and payload digest must exactly match the authorization decision.
- The worker must own a running execution; the supplied revision must match the record.
- Heartbeat is an atomic expected-revision transition. Only applied or same-operation duplicate proceeds.
- Approval consumption must complete before dispatch; only consumed or same-operation duplicate proceeds.
- Dispatch uses the stable executionId and idempotencyKey. No automatic retry occurs at any stage.
- A denied authorization causes zero persistence and dispatch calls.

## Failure and recovery semantics
This coordinator does **not** create a distributed transaction across task persistence, approval persistence and the external dispatcher. The heartbeat may be committed even if approval consumption or dispatch later fails. Approval may be consumed even if the dispatcher response is ambiguous. Errors preserve execution persistence evidence and, when available, approval-consumption evidence. Reconciliation must query durable records and dispatcher state using the same executionId, operationId and idempotencyKey; never mint a replacement identity to retry an ambiguous operation.

A blocked approval or dispatch result leaves the execution in its running state with the extended lease. The caller/worker supervisor must explicitly transition it to retry_wait, failed, or another valid recovery state after reconciliation; this contract does not silently do so.

## Production boundary
This is a provider-neutral orchestration contract only. It does not implement a live database adapter, transaction across stores, worker runtime, cryptographic identity verification, authorization policy storage, external dispatch, exactly-once effects, or recovery scheduler. Production adapters must enforce authenticated tenant predicates, atomic CAS, durable tenant-scoped idempotency, approval single-use, audit events, and immediate policy rechecks. No schema, migration, RLS policy, production data or external service is changed by this contract.
