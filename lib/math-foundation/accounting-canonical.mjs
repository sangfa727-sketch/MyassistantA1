import { createHash } from "node:crypto";

const MAX_DEPTH = 64;
const MAX_NODES = 100_000;
const HASH_RE = /^[a-f0-9]{64}$/;

function invalid(message) {
  throw new TypeError("Invalid accounting canonical value: " + message);
}

/**
 * Canonical JSON for A1 accounting commands/events.
 * Rules: JSON primitives only; finite numbers; -0 normalizes to 0;
 * arrays preserve order; object keys sort by JS UTF-16 code-unit order;
 * only plain objects with enumerable own data properties are accepted.
 * Undefined, bigint, functions, symbols, accessors, sparse arrays, cycles,
 * exotic prototypes and excessive depth/size are rejected.
 */
export function canonicalizeAccountingJson(value) {
  const ancestors = new Set();
  let nodes = 0;

  function visit(current, depth) {
    nodes += 1;
    if (nodes > MAX_NODES) invalid("maximum node count exceeded");
    if (depth > MAX_DEPTH) invalid("maximum nesting depth exceeded");

    if (current === null) return "null";
    if (typeof current === "string" || typeof current === "boolean") {
      return JSON.stringify(current);
    }
    if (typeof current === "number") {
      if (!Number.isFinite(current)) invalid("numbers must be finite");
      return Object.is(current, -0) ? "0" : JSON.stringify(current);
    }
    if (typeof current !== "object") invalid("value is not JSON-compatible");
    if (ancestors.has(current)) invalid("circular reference detected");

    ancestors.add(current);
    try {
      if (Array.isArray(current)) {
        const ownKeys = Reflect.ownKeys(current);
        for (const key of ownKeys) {
          if (key === "length") continue;
          if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key) ||
              Number(key) >= current.length || String(Number(key)) !== key) {
            invalid("arrays cannot contain extra or symbol properties");
          }
          const descriptor = Object.getOwnPropertyDescriptor(current, key);
          if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
            invalid("array elements must be enumerable data properties");
          }
        }
        const items = [];
        for (let index = 0; index < current.length; index += 1) {
          if (!Object.hasOwn(current, index)) invalid("sparse arrays are not supported");
          items.push(visit(current[index], depth + 1));
        }
        return "[" + items.join(",") + "]";
      }

      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null) {
        invalid("objects must have a plain or null prototype");
      }
      const keys = Reflect.ownKeys(current);
      if (keys.some(key => typeof key !== "string")) invalid("symbol keys are not supported");
      const normalizedKeys = keys.sort();
      const fields = [];
      for (const key of normalizedKeys) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
          invalid("object properties must be enumerable data properties");
        }
        fields.push(JSON.stringify(key) + ":" + visit(descriptor.value, depth + 1));
      }
      return "{" + fields.join(",") + "}";
    } finally {
      ancestors.delete(current);
    }
  }

  return visit(value, 0);
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function hashCanonicalAccountingValue(value) {
  return sha256(canonicalizeAccountingJson(value));
}

/** Hashes an immutable event envelope, linked to the preceding event hash. */
export function hashAccountingJournalEvent({ event, previousHash = null } = {}) {
  if (previousHash !== null &&
      (typeof previousHash !== "string" || !HASH_RE.test(previousHash))) {
    throw new TypeError("previousHash must be null or a lowercase SHA-256 hex digest.");
  }
  return hashCanonicalAccountingValue({
    domain: "A1_ACCOUNTING_JOURNAL_EVENT_V1",
    previousHash,
    event
  });
}

/** Stable request digest for durable idempotency records. */
export function digestAccountingCommand(command) {
  return hashCanonicalAccountingValue({
    domain: "A1_ACCOUNTING_COMMAND_V1",
    command
  });
}
