# Task Execution Lifecycle Contract Foundation

## Purpose

The task-execution contract defines a deterministic, side-effect-free state machine for one planned task. It is a foundation for a future worker runtime, not an execution engine.

## State model

- `queued`: eligible to be claimed.
- `claimed`: a worker owns a bounded lease but has not started work.
- `running`: the lease owner has started work.
- `retry_wait`: a retryable failure or expired lease has scheduled a later attempt.
- `succeeded`, `failed`, `cancelled`: terminal states.

## Supported transitions

- `claim`: queued or due retry_wait → claimed; increments attempt and assigns a worker lease.
- `start`: claimed → running; requires the same worker and an unexpired lease.
- `heartbeat`: claimed/running → same state; extends the same worker's lease by at most 15 minutes.
- `succeed`: running → succeeded; requires the current worker and a live lease.
- `fail`: claimed/running → retry_wait or failed; retry requires a bounded future retryAt and remaining attempts.
- `reclaim_expired`: expired claimed/running lease → retry_wait or failed.
- `cancel`: non-terminal → cancelled; leased work requires the current worker.

Every transition requires an expected revision and strictly increasing UTC timestamp. Terminal states cannot transition. Attempts are bounded to 1–10; leases to 15 minutes; retry delay to 24 hours. Inputs are strictly validated, including plain-data objects, accessors, digest format, and nested resource fields.

## Safety boundaries

This module does not invoke tools, execute tasks, persist records, authorize actors, authenticate workers, reserve resources, or guarantee exactly-once effects. The idempotency key and payload digest are validated and carried as stable identity evidence only; they are not enforced globally by this pure contract.

A production adapter must:
1. Derive actor and tenant scope from authenticated server-side identity, never from this untrusted record.
2. Enforce a unique tenant-scoped idempotency key and bind it to the immutable payload digest.
3. Claim and transition using an atomic compare-and-swap / database transaction with revision checks.
4. Verify capability policy and approval evidence immediately before each sensitive effect.
5. Use durable worker leases, trusted server time, bounded retries, backoff, dead-letter handling, and cancellation checks.
6. Make external effects idempotent where supported; reconcile ambiguous outcomes rather than blindly retrying.
7. Audit immutable transition events and prevent cross-tenant reads or writes.

## Evaluation

The unit suite covers valid lifecycle transitions, worker ownership, stale revisions, lease expiry, heartbeat bounds, retry timing, attempt exhaustion, cancellation, malformed/accessor inputs, and input/output isolation. CI is required before merge. This suite is not evidence of distributed concurrency, database atomicity, worker runtime correctness, or production authorization.
