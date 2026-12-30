# Evidence-Bound Task Execution Recovery

## Purpose
coordinateTaskExecutionRecoveryWithEvidence(input) composes the external-effect observation contract with the durable task-execution recovery coordinator. It validates one fresh observation against the exact execution and dispatch operation before considering a recovery write.

## Required bindings
The caller supplies the persisted task-execution record and trusted current UTC time, externalOperationId (the exact operation identifier assigned by the dispatcher/provider), the provider-neutral observation envelope, an optional retry time, and the durable task-execution persistence adapter.

The evidence validator binds execution ID, actor, tenant, external operation ID, payload digest, and idempotency key. It enforces the observation freshness window and timestamp ordering. The external operation ID is intentionally distinct from the coordinator's internal persistence operation ID ({executionId}:recovery:{revision}); the two must never be substituted for one another.

## Recovery policy
- Only fresh, exactly bound not_started or not_accepted evidence can reach the safe expired-lease reclaim path.
- accepted, completed, and unknown produce reconciliation-required decisions and never call the persistence adapter.
- Missing, stale, future-dated, malformed, or mismatched evidence throws before persistence.
- The persistence adapter is called at most once by the existing coordinator; ambiguous persistence errors are surfaced with stable recovery evidence and are never automatically retried.
- No external effect is dispatched by this module.

## Trust boundary
This module validates evidence shape, freshness, and operation binding; it does not authenticate the source or prove provider truth. Production callers must obtain observations only from a server-side authenticated, allow-listed dispatcher/provider adapter, verify signatures or equivalent source authentication where supported, use trusted server time, and preserve immutable provenance/audit records. Never construct evidence from an LLM conclusion, user text, or a timeout.

The existing low-level coordinator remains available for compatibility, but production recovery entry points should use this evidence-bound API and must not accept caller-selected effect status as proof.

No database schema, migration, RLS policy, production data, worker, or external provider is changed.
