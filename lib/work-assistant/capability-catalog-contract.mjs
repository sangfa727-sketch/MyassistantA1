const INTENTS = new Set([
  "information", "calculation", "business_analysis", "recordkeeping",
  "research", "planning", "communication", "transaction", "navigation"
]);
const EFFECTS = new Set(["read_only", "draft_write", "external_action", "financial_action", "destructive"]);
const APPROVALS = new Set(["none", "user_confirmation", "elevated_confirmation"]);
const CATALOG_KEYS = ["version", "capabilities"];
const CAPABILITY_KEYS = ["id", "name", "description", "intents", "effect", "approval", "enabled"];
const MAX_CAPABILITIES = 100;

function assertPlainDataObject(value, allowedKeys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(\`\${label} must be a plain object\`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(\`\${label} must be a plain object\`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowedKeys.includes(key)) {
      throw new TypeError(\`\${label} contains an unsupported field\`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(\`\${label} must not contain accessor properties\`);
    }
  }
}

function readDenseArray(value, maxItems, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maxItems) {
    throw new TypeError(\`\${label} must be a plain array with at most \${maxItems} items\`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes("length")) {
    throw new TypeError(\`\${label} must be a dense data array\`);
  }
  const items = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(\`\${label} must not contain accessors or holes\`);
    }
    items.push(descriptor.value);
  }
  return items;
}

function cleanText(value, maxLength, label) {
  if (typeof value !== "string") throw new TypeError(\`\${label} must be text\`);
  const normalized = value.normalize("NFC").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/gu, " ").trim();
  if (!normalized || normalized.length > maxLength) {
    throw new TypeError(\`\${label} must contain 1 to \${maxLength} characters\`);
  }
  return normalized;
}

function readUniqueTextList(value, label, maxItems = 20) {
  const items = readDenseArray(value, maxItems, label).map((item) => cleanText(item, 80, \`\${label} item\`));
  if (new Set(items).size !== items.length) throw new TypeError(\`\${label} items must be unique\`);
  return items;
}

/**
 * Validate a declarative capability catalog.
 * Catalog entries describe possible operations; they never grant authority or execute anything.
 */
export function validateCapabilityCatalog(input) {
  assertPlainDataObject(input, CATALOG_KEYS, "capability catalog");
  if (input.version !== 1) throw new TypeError("version must be 1");
  const values = readDenseArray(input.capabilities, MAX_CAPABILITIES, "capabilities");
  const capabilities = values.map((item) => {
    assertPlainDataObject(item, CAPABILITY_KEYS, "capability");
    const id = cleanText(item.id, 80, "capability.id");
    const name = cleanText(item.name, 120, "capability.name");
    const description = cleanText(item.description, 500, "capability.description");
    const intents = readUniqueTextList(item.intents, "capability.intents");
    if (!intents.length || intents.some((intent) => !INTENTS.has(intent))) {
      throw new TypeError("capability.intents must contain supported, unique intents");
    }
    if (!EFFECTS.has(item.effect)) throw new TypeError("capability.effect is invalid");
    if (!APPROVALS.has(item.approval)) throw new TypeError("capability.approval is invalid");
    if (typeof item.enabled !== "boolean") throw new TypeError("capability.enabled must be boolean");
    if (item.effect === "read_only" && item.approval !== "none") {
      throw new TypeError("read_only capabilities must use approval none");
    }
    if (item.effect !== "read_only" && item.approval === "none") {
      throw new TypeError("non-read_only capabilities require an explicit approval level");
    }
    if ((item.effect === "financial_action" || item.effect === "destructive") &&
        item.approval !== "elevated_confirmation") {
      throw new TypeError("financial and destructive capabilities require elevated confirmation");
    }
    return { id, name, description, intents, effect: item.effect, approval: item.approval, enabled: item.enabled };
  });
  const ids = capabilities.map((item) => item.id);
  if (new Set(ids).size !== ids.length) throw new TypeError("capability IDs must be unique");
  return { version: 1, capabilities };
}
