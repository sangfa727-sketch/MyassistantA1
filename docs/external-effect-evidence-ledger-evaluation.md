# External-Effect Evidence Ledger Evaluation

Suite ID: `work-assistant.external-effect-evidence-ledger@1.0.0`

This deterministic evaluation suite measures the provider-neutral append-only evidence ledger port using an in-memory test adapter. It does not connect to Neon or another database, authenticate real providers, or perform external effects.

## Cases

1. Recompute the documented SHA-256 evidence identity from tenant, execution, operation, source, and evidence IDs.
2. Verify exact same-evidence replay is acknowledged as a duplicate without creating a second logical record.
3. Verify each evidence identity dimension isolates records across tenant, execution, operation, source, and evidence.
4. Verify the adapter receives one frozen request with exact actor, tenant, execution, operation, payload-digest, and idempotency bindings.
5. Verify replay rejection and binding conflict are explicit non-success outcomes.
6. Reject acknowledgements with wrong tenant/operation bindings or altered authentication provenance.
7. Propagate ambiguous adapter failures without automatic retry.
8. Reject stale observations and untrusted verification timestamps before persistence is invoked.

## Measurement boundaries

The suite validates deterministic in-process port behavior and fixture-level identity semantics only. It does not prove database transaction atomicity, cross-process uniqueness, tenant row isolation/RLS, immutable storage, provider signature authenticity, key rotation/revocation, durable replay prevention, or exactly-once external effects. Those guarantees require a concrete server-side adapter and provider-backed fault-injection tests. No schema, migration, RLS policy, production data, or external service is changed.
