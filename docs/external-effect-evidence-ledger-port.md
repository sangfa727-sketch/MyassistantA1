# Durable External-Effect Evidence Ledger Port

## Purpose

`appendAuthenticatedExternalEffectEvidence(adapter, input)` provides a provider-neutral append-only persistence boundary for external-effect observations that have already passed Ed25519 verification and exact execution/operation binding.

## Trust and identity binding

The port revalidates the observation against the expected execution, actor, tenant, external operation, payload digest, idempotency key, and caller-supplied trusted time. Authentication provenance must identify Ed25519, the same source as the observation, a key ID, a SHA-256 digest of the signed payload, and a verification time exactly equal to the trusted request time.

A deterministic SHA-256 evidence key is derived from tenant, execution, operation, source, and evidence ID. The persistence adapter must enforce tenant-scoped uniqueness atomically. Reuse of the same identity with identical content may return `duplicate`; conflicting content must return `replay_rejected` or `binding_conflict`.

## Adapter contract

The adapter implements `version: 1` and `appendExternalEffectEvidence(request)`. It must append immutable records, enforce tenant scope and uniqueness in one transaction, and never overwrite prior evidence. The port invokes the method exactly once, validates its normalized result, and propagates ambiguous errors without retry.

## Limits

This change is a contract/port only. It does not implement a database adapter, schema, unique index, RLS, durable storage, cryptographic verification itself, provider integration, or immutable audit infrastructure. Callers must pass provenance only from the authenticated Ed25519 adapter; the port checks provenance shape and binding, not the truth of the cryptographic claim. A live adapter must atomically persist evidence and enforce uniqueness/replay rules before this is production-ready.
