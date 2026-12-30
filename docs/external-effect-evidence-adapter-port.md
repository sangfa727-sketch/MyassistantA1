# External Effect Evidence Adapter Port

## Purpose
`coordinateTaskExecutionRecoveryFromEvidenceAdapter(input)` obtains a single provider-neutral external-effect observation from an injected server-side adapter and then delegates to the evidence-bound recovery coordinator.

## Adapter contract
The adapter must expose `version: 1` as an own data property and an `observeExternalEffect(request)` method. The port validates the adapter shape without invoking it, creates a frozen request bound to execution ID, actor, tenant, exact external operation ID, payload digest, idempotency key, and caller-supplied trusted UTC time, then invokes the method exactly once.

The adapter returns the observation envelope defined by `validateExternalEffectObservation`. That validator enforces exact operation binding, SHA-256 digest binding, timestamp ordering, and freshness. Only validated `not_started` or `not_accepted` evidence can permit safe expired-lease recovery. `accepted`, `completed`, and `unknown` require reconciliation and do not persist a recovery transition.

## Failure behavior
- Adapter shape errors fail before provider invocation.
- Provider errors propagate unchanged; the port never retries an ambiguous read.
- Malformed, stale, future-dated, or mismatched evidence fails before persistence.
- Persistence remains delegated to the existing durable recovery coordinator and is called at most once.
- This port never dispatches external work.

## Security boundary and production requirements
This is an adapter port, not a provider-authentication implementation. It does not cryptographically authenticate a provider, verify signatures, prove provider truth, or establish that an adapter implementation is trusted. Production composition must inject only a server-side authenticated and allow-listed adapter, verify provider signatures or equivalent source authentication where supported, use trusted server time, and preserve immutable provenance/audit evidence. Never implement this adapter using LLM output, user-supplied text, or a timeout guess.

No database schema, migration, RLS policy, production data, worker runtime, or external provider integration is changed.
