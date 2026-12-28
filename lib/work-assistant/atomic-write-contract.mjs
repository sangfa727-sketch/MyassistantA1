const SCOPE_KEYS = ["version", "actorId", "tenantId", "resourceType", "resourceId"];
const PROPOSAL_KEYS = ["version", "operationId", "scope", "expectedRevision", "nextRevision", "payloadDigest", "createdAt"];
const RESULT_KEYS = ["version", "operationId", "status", "expectedRevision", "actualRevision"];
const RESULT_STATUSES = new Set(["applied", "conflict", "not_found", "duplicate"]);
const MAX_ID = 200;

function plain(value, keys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(label + " must be a plain object");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError(label + " must be a plain object");
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (!descriptor || !keys.includes(key) || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(label + " contains an unsupported field or accessor");
    }
  }
}
function text(value, label, max = MAX_ID) {
  if (typeof value !== "string") throw new TypeError(label + " must be text");
  const result = value.normalize("NFC").trim();
  if (!result || result.length > max || [...result].some((c) => { const n = c.codePointAt(0); return n < 32 || n === 127; })) {
    throw new TypeError(label + " is invalid");
  }
  return result;
}
function timestamp(value, label) {
  const result = text(value, label, 20);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(result) ||
      !Number.isFinite(Date.parse(result)) ||
      new Date(Date.parse(result)).toISOString().slice(0, 19) + "Z" !== result) {
    throw new TypeError(label + " must be a valid UTC ISO timestamp (seconds precision)");
  }
  return result;
}
function digest(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) throw new TypeError("payloadDigest must be a SHA-256 hex digest");
  return value.toLowerCase();
}
function scopeOf(value) {
  plain(value, SCOPE_KEYS, "scope");
  if (value.version !== 1) throw new TypeError("scope version must be 1");
  return {
    version: 1,
    actorId: text(value.actorId, "scope.actorId"),
    tenantId: text(value.tenantId, "scope.tenantId"),
    resourceType: text(value.resourceType, "scope.resourceType", 80),
    resourceId: text(value.resourceId, "scope.resourceId")
  };
}

/**
 * Build a side-effect-free proposal for one tenant-scoped atomic revision write.
 * expectedRevision=0 means create-if-absent; positive values mean update-if-current-revision-matches.
 * A storage adapter must enforce scope predicates and revision comparison in one transaction/statement.
 */
export function createAtomicWriteProposal(input) {
  plain(input, ["version", "operationId", "scope", "expectedRevision", "nextRecord", "payloadDigest", "now"], "atomic write input");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || input.expectedRevision >= Number.MAX_SAFE_INTEGER) {
    throw new TypeError("expectedRevision must be a non-negative safe integer below the revision limit");
  }
  plain(input.nextRecord, ["actorId", "tenantId", "revision"], "nextRecord");
  const scope = scopeOf(input.scope);
  const operationId = text(input.operationId, "operationId");
  const now = timestamp(input.now, "now");
  const nextRecord = input.nextRecord;
  if (text(nextRecord.actorId, "nextRecord.actorId") !== scope.actorId ||
      text(nextRecord.tenantId, "nextRecord.tenantId") !== scope.tenantId) {
    throw new TypeError("nextRecord actor/tenant must match the authenticated scope");
  }
  if (nextRecord.revision !== input.expectedRevision + 1) {
    throw new TypeError("nextRecord revision must equal expectedRevision + 1");
  }
  return {
    version: 1,
    operationId,
    scope,
    expectedRevision: input.expectedRevision,
    nextRevision: input.expectedRevision + 1,
    payloadDigest: digest(input.payloadDigest),
    createdAt: now
  };
}

/**
 * Validate the normalized outcome returned by a trusted atomic storage adapter.
 * This validates response shape only; it cannot prove that the database performed an atomic write.
 */
export function validateAtomicWriteResult(proposalInput, resultInput) {
  plain(proposalInput, PROPOSAL_KEYS, "atomic write proposal");
  plain(resultInput, RESULT_KEYS, "atomic write result");
  if (proposalInput.version !== 1 || resultInput.version !== 1) throw new TypeError("version must be 1");
  scopeOf(proposalInput.scope);
  digest(proposalInput.payloadDigest);
  timestamp(proposalInput.createdAt, "createdAt");
  const proposal = {
    version: 1,
    operationId: text(proposalInput.operationId, "operationId"),
    expectedRevision: proposalInput.expectedRevision,
    nextRevision: proposalInput.nextRevision
  };
  if (!Number.isSafeInteger(proposal.expectedRevision) || proposal.expectedRevision < 0 ||
      !Number.isSafeInteger(proposal.nextRevision) || proposal.nextRevision !== proposal.expectedRevision + 1) {
    throw new TypeError("proposal revisions are invalid");
  }
  if (!RESULT_STATUSES.has(resultInput.status)) throw new TypeError("result status is invalid");
  const operationId = text(resultInput.operationId, "result.operationId");
  if (operationId !== proposal.operationId) throw new TypeError("result operationId does not match proposal");
  if (resultInput.expectedRevision !== proposal.expectedRevision) throw new TypeError("result expectedRevision does not match proposal");
  const actualRevision = resultInput.actualRevision;
  if (actualRevision !== null && (!Number.isSafeInteger(actualRevision) || actualRevision < 0)) {
    throw new TypeError("actualRevision must be null or a non-negative safe integer");
  }
  if (resultInput.status === "applied" && actualRevision !== proposal.nextRevision) {
    throw new TypeError("applied result must report the proposed nextRevision");
  }
  if (resultInput.status === "conflict" && (actualRevision === null || actualRevision === proposal.expectedRevision)) {
    throw new TypeError("conflict result must report a different existing revision");
  }
  if (resultInput.status === "not_found" && (proposal.expectedRevision === 0 || actualRevision !== null)) {
    throw new TypeError("not_found is only valid for an update with no current record");
  }
  if (resultInput.status === "duplicate" && actualRevision === null) {
    throw new TypeError("duplicate result must identify the existing record revision");
  }
  return {
    version: 1,
    operationId,
    status: resultInput.status,
    expectedRevision: proposal.expectedRevision,
    actualRevision
  };
}
