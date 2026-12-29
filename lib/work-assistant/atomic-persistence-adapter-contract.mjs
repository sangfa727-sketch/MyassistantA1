import { validateAtomicWriteResult } from "./atomic-write-contract.mjs";

const ADAPTER_KEYS = ["version", "applyAtomicWrite"];
const PROPOSAL_KEYS = ["version", "operationId", "scope", "expectedRevision", "nextRevision", "payloadDigest", "createdAt"];

function plain(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be an object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) throw new TypeError(label + " must not contain symbols, non-enumerable fields, or accessors");
  }
}

function methodOf(adapter) {
  let current = adapter;
  while (current !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(current, "applyAtomicWrite");
    if (descriptor) {
      if (!("value" in descriptor)) throw new TypeError("adapter.applyAtomicWrite must not be an accessor");
      if (typeof descriptor.value !== "function") throw new TypeError("adapter.applyAtomicWrite must be a function");
      return descriptor.value;
    }
    current = Object.getPrototypeOf(current);
  }
  throw new TypeError("adapter.applyAtomicWrite is required");
}

function normalizeProposal(input) {
  plain(input, "proposal");
  for (const key of Reflect.ownKeys(input)) {
    if (!PROPOSAL_KEYS.includes(key)) throw new TypeError("proposal contains an unsupported field");
  }
  if (input.version !== 1) throw new TypeError("proposal version must be 1");
  plain(input.scope, "proposal.scope");
  const scopeKeys = ["version", "actorId", "tenantId", "resourceType", "resourceId"];
  for (const key of Reflect.ownKeys(input.scope)) {
    if (!scopeKeys.includes(key)) throw new TypeError("proposal.scope contains an unsupported field");
  }
  const normalized = {
    version: 1,
    operationId: input.operationId,
    scope: input.scope && {
      version: input.scope.version,
      actorId: input.scope.actorId,
      tenantId: input.scope.tenantId,
      resourceType: input.scope.resourceType,
      resourceId: input.scope.resourceId
    },
    expectedRevision: input.expectedRevision,
    nextRevision: input.nextRevision,
    payloadDigest: input.payloadDigest,
    createdAt: input.createdAt
  };
  validateAtomicWriteResult(normalized, {
    version: 1,
    operationId: normalized.operationId,
    status: "applied",
    expectedRevision: normalized.expectedRevision,
    actualRevision: normalized.nextRevision
  });
  return normalized;
}

/**
 * Validate the minimal adapter port without executing it.
 * The adapter implementation remains responsible for authenticated tenant predicates,
 * atomic SQL/CAS, durable idempotency, and audit persistence.
 */
export function validateAtomicPersistenceAdapter(adapter) {
  if (adapter === null || typeof adapter !== "object" || Array.isArray(adapter)) {
    throw new TypeError("adapter must be an object");
  }
  const versionDescriptor = Object.getOwnPropertyDescriptor(adapter, "version");
  if (!versionDescriptor || !("value" in versionDescriptor) || versionDescriptor.value !== 1) {
    throw new TypeError("adapter.version must be an own data property equal to 1");
  }
  methodOf(adapter);
  return { version: 1, supportedOperations: ["atomic_write"] };
}

/**
 * Dispatch exactly one atomic write to a validated adapter.
 * No retries are performed: after an ambiguous transport failure the caller must reconcile
 * by operationId and payloadDigest before attempting another write.
 */
export async function applyAtomicWrite(adapter, proposalInput) {
  validateAtomicPersistenceAdapter(adapter);
  const proposal = normalizeProposal(proposalInput);
  const request = Object.freeze({
    ...proposal,
    scope: Object.freeze({ ...proposal.scope })
  });
  const method = methodOf(adapter);
  const rawResult = await method.call(adapter, request);
  return validateAtomicWriteResult(request, rawResult);
}
