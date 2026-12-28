# Workflow Orchestration Foundation

## Purpose

Provide a deterministic, dependency-aware scheduling proposal for validated A1 task plans. This first slice establishes scheduling semantics without starting work or granting execution authority.

## Scheduling contract

- `createWorkflowSchedule(input)` accepts a version-1 validated task plan, completed task IDs, and a bounded parallelism limit.
- Only `ready` task plans can be scheduled. A plan requiring clarification is rejected before scheduling.
- Completed IDs must be unique, known to the plan, and dependency-closed: every prerequisite of a completed task must also be completed.
- Remaining tasks are grouped into deterministic execution waves. A task enters a wave only when all of its dependencies are completed or belong to an earlier wave.
- Tasks that are simultaneously available retain their original task-plan declaration order.
- Each wave is bounded by `maxParallel` (1–10). The first wave is exposed as `nextTaskIds`; all proposed work is exposed as `remainingTaskIds`.
- A schedule with no remaining tasks is marked `completed`.

## Trust and execution boundary

- The task plan and all IDs are untrusted input and are revalidated.
- Unknown fields, accessors, sparse arrays, duplicate IDs, unknown completed IDs, invalid dependency completion state, and invalid parallelism are rejected.
- The result is an isolated proposal. It does not invoke tools, start tasks, persist state, verify preconditions, reserve resources, or authorize actions.
- This pure scheduler does not provide distributed locking, worker leases, retries, cancellation, timeout handling, idempotency, fairness, or recovery after process failure.
- A production orchestrator must revalidate actor/tenant scope and permissions server-side, atomically claim tasks, persist state transitions, and verify approvals immediately before any effectful action.

## Current scope

This foundation is a deterministic scheduling primitive, not a production workflow runtime. Future slices should separately design execution state, task claims/leases, retries and idempotency, cancellation and compensation, failure propagation, observability, and human approval checkpoints.
