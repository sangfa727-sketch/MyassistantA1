# A1 Evaluation Foundation

## Purpose

Provide a deterministic, auditable evaluation contract for A1 engines. Evaluation is separate from production business execution: it measures known fixtures and reports evidence; it must not mutate user data or silently change engine behavior.

## Initial core contract

- A suite has a stable ID, semantic version, and non-empty set of uniquely identified cases.
- Each case contains explicit input and expected output values.
- The runner receives a synchronous engine adapter, passes it a structured clone of each fixture input, and compares returned values using deep structural equality.
- Promise/thenable results are recorded as errors; async adapters require a separately designed async runner.
- Every case yields `passed`, `failed`, or `error`; one error does not stop later cases.
- Reports include suite identity, totals, pass rate, and per-case evidence.
- Suite definitions reject unknown fields, duplicate IDs, and accessor properties.

## Existing evaluation slices

The evaluation foundation currently contains deterministic suites for business/accounting, memory retrieval/lifecycle, memory relevance/ranking, memory ambiguity/conflicts, memory trust-boundary/adversarial retrieval, memory alternative review, and work-context lifecycle transitions. Each suite uses fixed expected values and clearly documents its coverage limits.

## Workflow scheduling evaluation slice

- `workflow.scheduling-determinism@1.0.0` evaluates dependency ordering, bounded parallelism, declaration-order determinism, resume from completed prerequisites, all-completed plans, dependency-closure rejection, unknown and duplicate completed IDs, invalid parallelism, and clarification-plan rejection.
- Direct regression tests cover hostile accessor properties without invoking getters, sparse completed-ID arrays, input immutability, output-array isolation, and both supported parallelism boundaries.
- The suite evaluates the pure scheduling proposal only. It does not execute tasks, invoke tools, persist workflow state, authenticate actors or tenants, authorize actions, reserve resources, or prove concurrency safety.
- These fixtures are selected known-answer coverage, not proof of complete scheduler correctness. Distributed locking, worker leases, retries, timeout, cancellation, recovery, fairness, and production authorization remain separate runtime design work.

## Quality boundaries

- This framework and the initial suites are not proof that any A1 engine is universally accurate.
- Floating-point arithmetic must not be used as the oracle for financial evaluation. Math suites must use exact decimal/string fixtures and independently verified expected values.
- Do not use aggregate pass rate alone as a release gate; critical cases and severity-weighted failures must remain visible.
- Evaluation fixtures must be versioned and reviewed. Never place secrets or real customer data in fixtures.
- No production database, auth, hosting, or user data changes are part of this foundation.

## Next slices

1. Expand exact-decimal business/accounting suites with boundary, invalid-input, and rounding-mode coverage.
2. Add trust-boundary and adversarial query/retrieval coverage; assess semantic retrieval separately.
3. Add reasoning quality rubrics with explicit evidence and human-review labels; do not present subjective scores as objective truth.
4. Add regression baselines and CI reporting after suite coverage and severity policy are defined.
