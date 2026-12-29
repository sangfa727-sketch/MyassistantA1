# Durable Execution Coordinator Evaluation

Suite ID: `work-assistant.durable-execution-coordinator@1.0.0`

This deterministic evaluation suite measures the coordinator's safety-critical ordering and failure semantics. It is measurement-only: it does not execute production work, mutate user data, contact external systems, or provide a live database adapter.

## Cases

1. Valid execution persists the worker lease heartbeat before exactly one dispatch.
2. Suspended tenant membership blocks with zero persistence and dispatch calls.
3. Tenant/resource substitution blocks before heartbeat persistence.
4. Persistence revision conflict blocks dispatch.
5. Ambiguous heartbeat failure preserves execution ID, operation ID, payload digest, idempotency key and expected revision for reconciliation.
6. Ambiguous dispatch failure preserves the committed persistence checkpoint and stable execution idempotency key.
7. Expired lease, mismatched trusted time and stale expected revision fail closed.
8. Accessor-bearing hostile input is rejected without invoking the getter.
9. Approval-required work without a durable approval-consumption adapter is blocked before heartbeat and dispatch.

## Limits

The suite validates deterministic in-process contracts and fixture behavior only. It does not prove database atomicity, cross-process single-use approval, cryptographic identity verification, distributed locking, real worker lease expiry, external dispatcher idempotency, exactly-once effects, recovery scheduling, or live tenant isolation. Production readiness still requires provider-backed integration tests against disposable infrastructure and fault-injection across persistence/approval/dispatch boundaries.
