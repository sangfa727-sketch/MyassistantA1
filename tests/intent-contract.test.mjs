import test from "node:test";
import assert from "node:assert/strict";
import { validateIntentAnalysis } from "../lib/work-assistant/intent-contract.mjs";

function valid(overrides = {}) {
  return {
    version: 1,
    status: "understood",
    intent: "calculation",
    confidence: 0.94,
    summary: "Calculate gross profit from the supplied purchase and sale prices.",
    entities: [{ type: "currency_amount", value: "1,500 MMK" }],
    missingInformation: [],
    clarificationQuestion: null,
    riskLevel: "low",
    ...overrides
  };
}

test("accepts a valid understood intent and returns an isolated normalized value", () => {
  const input = valid({ summary: "  Calculate\n gross   profit. " });
  const result = validateIntentAnalysis(input);
  assert.equal(result.summary, "Calculate gross profit.");
  assert.notEqual(result, input);
  assert.notEqual(result.entities, input.entities);
  assert.notEqual(result.entities[0], input.entities[0]);
});

test("accepts clarification only when missing information and a question are present", () => {
  const result = validateIntentAnalysis(valid({
    status: "needs_clarification",
    missingInformation: ["purchase_price"],
    clarificationQuestion: "What was the purchase price?"
  }));
  assert.equal(result.status, "needs_clarification");
  assert.throws(() => validateIntentAnalysis(valid({ status: "needs_clarification" })), /requires missing information and a question/);
  const ambiguous = validateIntentAnalysis(valid({
    status: "needs_clarification",
    intent: "unknown",
    missingInformation: ["requested_task"],
    clarificationQuestion: "What would you like me to help you do?"
  }));
  assert.equal(ambiguous.intent, "unknown");
});

test("accepts unsupported requests only with unknown intent", () => {
  assert.equal(validateIntentAnalysis(valid({ status: "unsupported", intent: "unknown" })).intent, "unknown");
  assert.throws(() => validateIntentAnalysis(valid({ status: "unsupported" })), /unsupported requests/);
});

test("rejects unknown fields and invalid enum or confidence values", () => {
  assert.throws(() => validateIntentAnalysis({ ...valid(), execute: true }), /unsupported field/);
  assert.throws(() => validateIntentAnalysis(valid({ intent: "transfer_funds" })), /intent is invalid/);
  assert.throws(() => validateIntentAnalysis(valid({ confidence: NaN })), /finite number/);
  assert.throws(() => validateIntentAnalysis(valid({ confidence: 1.01 })), /finite number/);
  assert.throws(() => validateIntentAnalysis(valid({ riskLevel: "approved" })), /riskLevel is invalid/);
});

test("rejects malformed entities, oversized arrays, duplicate missing fields, and control characters safely", () => {
  assert.throws(() => validateIntentAnalysis(valid({ entities: [{ type: "", value: "x" }] })), /entity.type/);
  assert.throws(() => validateIntentAnalysis(valid({ entities: Array.from({ length: 21 }, () => ({ type: "x", value: "y" })) })), /at most 20/);
  assert.throws(() => validateIntentAnalysis(valid({
    status: "needs_clarification",
    missingInformation: ["amount", "amount"],
    clarificationQuestion: "Which amount?"
  })), /must be unique/);
  assert.equal(validateIntentAnalysis(valid({ summary: "A\u0000B" })).summary, "A B");
});

test("rejects accessors without invoking them", () => {
  let invoked = false;
  const hostile = valid();
  Object.defineProperty(hostile, "intent", {
    enumerable: true,
    get() { invoked = true; return "calculation"; }
  });
  assert.throws(() => validateIntentAnalysis(hostile), /accessor/);
  assert.equal(invoked, false);

  const entities = [];
  Object.defineProperty(entities, "0", {
    enumerable: true,
    get() { invoked = true; return { type: "x", value: "y" }; }
  });
  entities.length = 1;
  assert.throws(() => validateIntentAnalysis(valid({ entities })), /accessors or holes/);
  assert.equal(invoked, false);
});

test("rejects inherited objects, sparse arrays, and inconsistent clarification state", () => {
  const inherited = Object.assign(Object.create({ intent: "calculation" }), valid());
  assert.throws(() => validateIntentAnalysis(inherited), /plain object/);
  const sparse = new Array(1);
  assert.throws(() => validateIntentAnalysis(valid({ entities: sparse })), /dense data array/);
  assert.throws(() => validateIntentAnalysis(valid({ clarificationQuestion: "Which?" })), /only needs_clarification/);
});
