const INTENTS = new Set([
  "information", "calculation", "business_analysis", "recordkeeping",
  "research", "planning", "communication", "transaction", "navigation", "unknown"
]);
const STATUSES = new Set(["understood", "needs_clarification", "unsupported"]);
const RISK_LEVELS = new Set(["none", "low", "elevated", "high", "critical"]);
const TOP_LEVEL_KEYS = [
  "version", "status", "intent", "confidence", "summary", "entities",
  "missingInformation", "clarificationQuestion", "riskLevel"
];
const ENTITY_KEYS = ["type", "value"];
const MAX_SUMMARY = 500;
const MAX_QUESTION = 500;
const MAX_ENTITY_ITEMS = 20;
const MAX_MISSING_ITEMS = 20;
const MAX_ENTITY_TEXT = 120;
const MAX_MISSING_TEXT = 160;

function assertPlainDataObject(value, allowedKeys, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowedKeys.includes(key)) {
      throw new TypeError(`${label} contains an unsupported field`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(`${label} must not contain accessor properties`);
    }
  }
}

function readDenseArray(value, maxItems, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > maxItems) {
    throw new TypeError(`${label} must be a plain array with at most ${maxItems} items`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes("length")) {
    throw new TypeError(`${label} must be a dense data array`);
  }
  const items = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError(`${label} must not contain accessors or holes`);
    }
    items.push(descriptor.value);
  }
  return items;
}

function cleanText(value, maxLength, label, allowEmpty = false) {
  if (typeof value !== "string") throw new TypeError(`${label} must be text`);
  const normalized = value.normalize("NFC").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/gu, " ").trim();
  if ((!allowEmpty && !normalized) || normalized.length > maxLength) {
    throw new TypeError(`${label} must contain ${allowEmpty ? "at most" : "1 to"} ${maxLength} characters`);
  }
  return normalized;
}

/**
 * Validate an untrusted intent interpretation and return a fresh, normalized value.
 * This contract describes a request; it never grants permission or executes actions.
 */
export function validateIntentAnalysis(input) {
  assertPlainDataObject(input, TOP_LEVEL_KEYS, "intent analysis");
  if (input.version !== 1) throw new TypeError("version must be 1");
  if (!STATUSES.has(input.status)) throw new TypeError("status is invalid");
  if (!INTENTS.has(input.intent)) throw new TypeError("intent is invalid");
  if (!RISK_LEVELS.has(input.riskLevel)) throw new TypeError("riskLevel is invalid");
  if (typeof input.confidence !== "number" || !Number.isFinite(input.confidence) ||
      input.confidence < 0 || input.confidence > 1) {
    throw new TypeError("confidence must be a finite number from 0 to 1");
  }

  const summary = cleanText(input.summary, MAX_SUMMARY, "summary");
  const entityValues = readDenseArray(input.entities, MAX_ENTITY_ITEMS, "entities");
  const entities = entityValues.map((entity) => {
    assertPlainDataObject(entity, ENTITY_KEYS, "entity");
    const type = cleanText(entity.type, 40, "entity.type");
    const value = cleanText(entity.value, MAX_ENTITY_TEXT, "entity.value");
    return { type, value };
  });
  const missingValues = readDenseArray(input.missingInformation, MAX_MISSING_ITEMS, "missingInformation");
  const missingInformation = missingValues.map((item) => cleanText(item, MAX_MISSING_TEXT, "missingInformation item"));
  if (new Set(missingInformation).size !== missingInformation.length) {
    throw new TypeError("missingInformation items must be unique");
  }

  const clarificationQuestion = input.clarificationQuestion === null
    ? null
    : cleanText(input.clarificationQuestion, MAX_QUESTION, "clarificationQuestion");

  if (input.status === "needs_clarification") {
    if (input.intent === "unknown" || !missingInformation.length || !clarificationQuestion) {
      throw new TypeError("needs_clarification requires a known intent, missing information, and a question");
    }
  } else if (clarificationQuestion !== null || missingInformation.length) {
    throw new TypeError("only needs_clarification may include missing information or a question");
  }
  if (input.status === "unsupported" && input.intent !== "unknown") {
    throw new TypeError("unsupported requests must use the unknown intent");
  }
  if (input.status === "understood" && input.intent === "unknown") {
    throw new TypeError("understood requests must have a recognized intent");
  }

  return {
    version: 1,
    status: input.status,
    intent: input.intent,
    confidence: input.confidence,
    summary,
    entities,
    missingInformation,
    clarificationQuestion,
    riskLevel: input.riskLevel
  };
}
