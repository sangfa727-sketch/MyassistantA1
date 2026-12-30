import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { validateExternalEffectObservation } from "./external-effect-reconciliation-contract.mjs";

const ENVELOPE_KEYS = ["version", "sourceId", "keyId", "algorithm", "payload", "signature"];
const SIGNED_PAYLOAD_KEYS = ["version", "sourceId", "keyId", "observation"];
const KEY_KEYS = ["sourceId", "keyId", "algorithm", "publicKeyPem", "enabled"];
const PROVIDER_KEYS = ["version", "readSignedObservation"];
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_KEYS = 100;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/u;

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(label + " must be a plain object");
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}

function text(value, label, max = 200) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const normalized = value.normalize("NFC").trim();
  if (!normalized || normalized.length > max || [...normalized].some((char) => {
    const code = char.codePointAt(0);
    return code < 32 || code === 127;
  })) throw new TypeError(label + " is invalid");
  return normalized;
}

function validateKeySet(trustedKeys) {
  if (!Array.isArray(trustedKeys) || Object.getPrototypeOf(trustedKeys) !== Array.prototype ||
      trustedKeys.length < 1 || trustedKeys.length > MAX_KEYS) {
    throw new TypeError("trustedKeys must be a plain array with between 1 and 100 entries");
  }
  for (const key of Reflect.ownKeys(trustedKeys)) {
    if (key === "length") continue;
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(trustedKeys, key) : null;
    const index = typeof key === "string" && /^(0|[1-9][0-9]*)$/u.test(key) ? Number(key) : -1;
    if (!descriptor || !Number.isSafeInteger(index) || index < 0 || index >= trustedKeys.length ||
        !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError("trustedKeys contains an unsupported field, sparse entry, or accessor");
    }
  }
  const seen = new Set();
  const normalized = [];
  for (let index = 0; index < trustedKeys.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(trustedKeys, String(index));
    if (!descriptor || !("value" in descriptor)) {
      throw new TypeError("trustedKeys contains a sparse entry or accessor");
    }
    const entry = descriptor.value;
    plain(entry, KEY_KEYS, "trustedKeys[" + index + "]");
    const sourceId = text(entry.sourceId, "trusted key sourceId", 120);
    const keyId = text(entry.keyId, "trusted key keyId", 120);
    if (entry.algorithm !== "Ed25519") throw new TypeError("trusted key algorithm must be Ed25519");
    if (entry.enabled !== true) throw new TypeError("trusted key must be explicitly enabled");
    if (typeof entry.publicKeyPem !== "string" || entry.publicKeyPem.length > 8192) {
      throw new TypeError("trusted key publicKeyPem must be a bounded SPKI PEM public key");
    }
    const publicKeyPem = entry.publicKeyPem.trim();
    const pemLines = publicKeyPem.split("\n").map((line) => line.endsWith("\r") ? line.slice(0, -1) : line);
    if (pemLines.length < 3 || pemLines[0] !== "-----BEGIN PUBLIC KEY-----" ||
        pemLines[pemLines.length - 1] !== "-----END PUBLIC KEY-----" ||
        pemLines.slice(1, -1).some((line) => !/^[A-Za-z0-9+/=]+$/u.test(line))) {
      throw new TypeError("trusted key publicKeyPem must be a bounded SPKI PEM public key");
    }
    const identity = JSON.stringify([sourceId, keyId]);
    if (seen.has(identity)) throw new TypeError("trusted key sourceId/keyId pairs must be unique");
    seen.add(identity);
    const publicKey = createPublicKey(publicKeyPem);
    if (publicKey.asymmetricKeyType !== "ed25519") {
      throw new TypeError("trusted public key must be Ed25519");
    }
    normalized.push(Object.freeze({ sourceId, keyId, algorithm: "Ed25519", publicKey }));
  }
  return Object.freeze(normalized);
}

/**
 * Verify a provider-signed, exact-byte JSON envelope with a server-configured Ed25519 key.
 * The signature covers the UTF-8 payload bytes; the signed payload binds sourceId and keyId.
 */
function verifyWithKeys(input, expected, keys) {
  plain(input, ENVELOPE_KEYS, "signed external effect envelope");
  if (input.version !== 1) throw new TypeError("envelope version must be 1");
  const sourceId = text(input.sourceId, "envelope sourceId", 120);
  const keyId = text(input.keyId, "envelope keyId", 120);
  if (input.algorithm !== "Ed25519") throw new TypeError("envelope algorithm must be Ed25519");
  if (typeof input.payload !== "string" || !input.payload || Buffer.byteLength(input.payload, "utf8") > MAX_PAYLOAD_BYTES) {
    throw new TypeError("envelope payload must be non-empty UTF-8 text no larger than 16384 bytes");
  }
  if (typeof input.signature !== "string" || !SIGNATURE_PATTERN.test(input.signature)) {
    throw new TypeError("envelope signature must be a canonical 64-byte base64url Ed25519 signature");
  }
  const signature = Buffer.from(input.signature, "base64url");
  if (signature.length !== 64 || signature.toString("base64url") !== input.signature) {
    throw new TypeError("envelope signature encoding is invalid");
  }

  if (!Array.isArray(keys)) throw new TypeError("trustedKeys must be an allow-listed key array");
  const trusted = keys.find((entry) => entry.sourceId === sourceId && entry.keyId === keyId && entry.algorithm === "Ed25519");
  if (!trusted) throw new TypeError("provider signing key is not allow-listed");

  const payloadBytes = Buffer.from(input.payload, "utf8");
  if (!verifySignature(null, payloadBytes, trusted.publicKey, signature)) {
    throw new TypeError("provider evidence signature verification failed");
  }

  let signed;
  try {
    signed = JSON.parse(input.payload);
  } catch {
    throw new TypeError("signed provider payload must be valid JSON");
  }
  plain(signed, SIGNED_PAYLOAD_KEYS, "signed provider payload");
  if (signed.version !== 1 || signed.sourceId !== sourceId || signed.keyId !== keyId) {
    throw new TypeError("signed provider payload identity does not match its envelope");
  }
  const observation = validateExternalEffectObservation(signed.observation, expected);
  if (observation.sourceId !== sourceId) {
    throw new TypeError("signed observation sourceId does not match authenticated source");
  }

  return Object.freeze({
    version: 1,
    observation,
    authentication: Object.freeze({
      algorithm: "Ed25519",
      sourceId,
      keyId,
      payloadSha256: createHash("sha256").update(payloadBytes).digest("hex"),
      verifiedAt: expected.now
    })
  });
}

export function verifyEd25519ExternalEffectEvidence(input, expected, trustedKeys) {
  return verifyWithKeys(input, expected, validateKeySet(trustedKeys));
}

/**
 * Compose an allow-listed Ed25519 verifier into the existing provider-neutral evidence port.
 * Provider responses are never trusted until the exact signed payload bytes verify.
 */
export function createEd25519AuthenticatedExternalEffectEvidenceAdapter(input) {
  plain(input, ["version", "providerAdapter", "trustedKeys"], "authenticated evidence adapter input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const provider = input.providerAdapter;
  plain(provider, PROVIDER_KEYS, "providerAdapter");
  if (provider.version !== 1 || typeof provider.readSignedObservation !== "function") {
    throw new TypeError("providerAdapter must expose version 1 and readSignedObservation");
  }
  const readSignedObservation = provider.readSignedObservation;
  const trustedKeys = validateKeySet(input.trustedKeys);

  async function observeAuthenticatedExternalEffect(request) {
    const envelope = await readSignedObservation.call(provider, request);
    return verifyWithKeys(envelope, {
      executionId: request.executionId,
      actorId: request.actorId,
      tenantId: request.tenantId,
      operationId: request.operationId,
      payloadDigest: request.payloadDigest,
      idempotencyKey: request.idempotencyKey,
      now: request.now
    }, trustedKeys);
  }

  return Object.freeze({
    version: 1,
    async observeExternalEffect(request) {
      return (await observeAuthenticatedExternalEffect(request)).observation;
    },
    observeAuthenticatedExternalEffect
  });
}
