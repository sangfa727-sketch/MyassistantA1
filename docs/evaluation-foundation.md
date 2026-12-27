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

## Quality boundaries

- This first slice is a framework primitive, not proof that any A1 engine is accurate.
- Floating-point arithmetic must not be used as the oracle for financial evaluation. Math suites must use exact decimal/string fixtures and independently verified expected values.
- Do not use aggregate pass rate alone as a release gate; critical cases and severity-weighted failures must remain visible.
- Evaluation fixtures must be versioned and reviewed. Never place secrets or real customer data in fixtures.
- No production database, auth, hosting, or user data changes are part of this foundation.

## Next slices

1. Add exact-decimal business/accounting evaluation suites using independently calculated expected outputs.
2. Add memory retrieval, trust-boundary, and lifecycle suites.
3. Add reasoning quality rubrics with explicit evidence and human-review labels; do not present subjective scores as objective truth.
4. Add regression baselines and CI reporting after suite coverage and severity policy are defined.
