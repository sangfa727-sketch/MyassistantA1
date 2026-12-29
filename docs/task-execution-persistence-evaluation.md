# Task Execution Persistence Evaluation

## Purpose

The deterministic evaluation suite checks the provider-neutral task execution persistence port independently of a live database or worker runtime. It measures whether the port accepts only correctly bound persistence outcomes and refuses unsafe or ambiguous outcomes.

## Suite

- ID: `work-assistant.task-execution-persistence`
- Version: `1.0.0`
- Cases: 9

The suite covers:

1. Exact deterministic transition accepted as `applied`.
2. Exact same-operation result accepted as `duplicate`.
3. Newer actor/tenant-scoped revision surfaced as `revision_conflict`, not success.
4. `not_found` accepted only with a null record.
5. Cross-tenant result binding rejected.
6. Fabricated persisted state rejected when it differs from the deterministic transition.
7. Invalid lifecycle command rejected before adapter invocation.
8. Ambiguous adapter failure propagated without automatic retry.
9. Accessor input rejected without invoking its getter or adapter.

## Execution

Run with the repository test command:

```sh
node --test tests/task-execution-persistence-evaluation.test.mjs
```

The test reports deterministic pass/fail counts and requires all nine cases to pass.

## Safety boundary

This is a measurement-only test suite. It does not connect to Neon or another database, mutate business data, run workers, or perform task effects. Passing fixtures prove only the local port contract behavior. They do not prove database atomicity, durable idempotency, tenant isolation, trusted identity, trusted lease time, or production recovery behavior. Those guarantees require a separately reviewed concrete adapter and integration tests against an isolated non-production database.
