# Ed25519 Authenticated External-Effect Evidence

## Purpose

`createEd25519AuthenticatedExternalEffectEvidenceAdapter(input)` composes a server-configured Ed25519 public-key allow-list with the existing provider-neutral evidence adapter port. The provider response is not passed to recovery until its exact signed payload bytes verify successfully.

## Provider envelope

The provider adapter implements `version: 1` and `readSignedObservation(request)`. It returns an envelope with exactly these fields:

- `version: 1`
- `sourceId`: provider/source identity
- `keyId`: key identifier selected from the server-side allow-list
- `algorithm: "Ed25519"`
- `payload`: UTF-8 JSON text, maximum 16 KiB
- `signature`: canonical base64url encoding of a 64-byte Ed25519 signature

The signature covers the exact UTF-8 bytes of `payload`. The signed JSON payload is a version-1 object containing `sourceId`, `keyId`, and the external-effect observation. Both signed identities must match the outer envelope. The observation is then checked against the expected execution, actor, tenant, external operation, payload digest, idempotency key, and trusted time.

## Trusted key configuration

The application server supplies 1–100 trusted key entries. Each entry contains `sourceId`, `keyId`, `algorithm: "Ed25519"`, PEM-encoded Ed25519 public key, and `enabled: true`. Duplicate source/key pairs, disabled keys, unsupported algorithms, malformed public keys, and unknown keys are rejected.

The key allow-list must come from trusted server configuration or a protected key-management system. Never accept public keys, source allow-lists, or enabled flags from a user, model response, tenant-controlled record, or provider response. Rotate keys by adding a new key ID, overlap only for a controlled migration window, then disable/remove the retired key.

## Failure and recovery behavior

- Invalid signature, unknown key, wrong algorithm, malformed payload, or signed identity mismatch fails closed.
- Exact operation binding and freshness validation still run after signature verification.
- Only authenticated `not_started` or `not_accepted` observations can permit the existing safe recovery path.
- Authenticated `accepted`, `completed`, or `unknown` observations require reconciliation and do not persist a recovery transition.
- Provider read errors propagate; no automatic retry or external dispatch is performed.

## Security limitations

This implements Ed25519 signature verification, not a complete provider integration. A provider must actually sign the documented payload format with the private key corresponding to a configured public key. It does not establish provider business truth beyond the signed statement, protect a compromised provider signing key, or supply key discovery/rotation automation, revocation distribution, durable replay detection, immutable audit storage, or provider-specific canonicalization. Freshness limits reduce replay exposure but do not prevent replay within the allowed window; production composition still needs durable evidence-ID/operation replay controls and immutable provenance.

The authenticated adapter exposes the verified observation plus authentication provenance (`algorithm`, `sourceId`, `keyId`, SHA-256 digest of the signed payload, and trusted verification time) to the recovery port. The port validates and returns this metadata with the recovery result. This is an in-process result only; durable audit persistence is not implemented by this change.\n\nThe current verifier supports Ed25519 only. Do not silently downgrade to unsigned evidence or another algorithm. Provider-specific signature formats and key lifecycle must be implemented and reviewed explicitly.

No database schema, migration, RLS policy, production data, worker runtime, or live external provider integration is changed.