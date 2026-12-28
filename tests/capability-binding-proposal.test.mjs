import test from "node:test";
import assert from "node:assert/strict";
import { proposeCapabilityBindings } from "../lib/work-assistant/capability-binding-proposal.mjs";

function intent(overrides = {}) {
  return {
    version: 1,
    status: "understood",
    intent: "transaction",
    confidence: 0.9,
    summary: "Prepare a supplier purchase.",
    entities: [],
    missingInformation: [],
    clarificationQuestion: null,
    riskLevel: "elevated",
    ...overrides
  };
}

function plan(overrides = {}) {
  return {
    version: 1,
    status: "ready",
    summary: "Prepare a purchase draft.",
    tasks: [{
      id: "prepare",
      title: "Prepare purchase draft",
      description: "Create a draft purchase order for review.",
      dependsOn: [],
      preconditions: [],
      inputs: ["supplier", "items"],
      expectedOutputs: ["purchase draft"]
    }],
    missingInformation: [],
    clarificationQuestion: null,
    ...overrides
  };
}

function catalog() {
  return {
    version: 1,
    capabilities: [
      {
        id: "purchase.create_draft",
        name: "Create purchase draft",
        description: "Prepare a purchase draft without submitting it.",
        intents: ["transaction", "planning"],
        effect: "draft_write",
        approval: "user_confirmation",
        enabled: true
      },
      {
        id: "payment.submit",
        name: "Submit payment",
        description: "Submit a payment after independent authorization checks.",
        intents: ["transaction"],
        effect: "financial_action",
        approval: "elevated_confirmation",
        enabled: true
      },
      {
        id: "purchase.legacy",
        name: "Legacy purchase tool",
        description: "Legacy disabled purchase capability.",
        intents: ["transaction"],
        effect: "draft_write",
        approval: "user_confirmation",
        enabled: false
      },
      {
        id: "inventory.read",
        name: "Read inventory",
        description: "Read inventory quantities.",
        intents: ["information"],
        effect: "read_only",
        approval: "none",
        enabled: true
      }
    ]
  };
}

test("proposes intent-matched candidates without selecting or authorizing any capability", () => {
  const result = proposeCapabilityBindings(intent(), plan(), catalog());
  assert.equal(result.status, "review_required");
  assert.equal(result.matchingBasis, "intent_label_only");
  assert.equal(result.taskBindings.length, 1);
  assert.equal(result.taskBindings[0].taskId, "prepare");
  assert.equal(result.taskBindings[0].status, "ambiguous_candidates");
  assert.deepEqual(result.taskBindings[0].candidates.map((item) => item.capabilityId), [
    "payment.submit", "purchase.create_draft", "purchase.legacy"
  ]);
  assert.deepEqual(result.selectedCapabilityIds, []);
  assert.equal(result.executionAuthorized, false);
  assert.equal(Object.hasOwn(result.taskBindings[0], "selectedCapabilityId"), false);
});

test("a single enabled candidate still requires review and retains effect and approval metadata", () => {
  const input = catalog();
  input.capabilities = [input.capabilities[0]];
  const result = proposeCapabilityBindings(intent(), plan(), input);
  assert.equal(result.taskBindings[0].status, "candidate_review_required");
  assert.deepEqual(result.taskBindings[0].candidates[0], {
    capabilityId: "purchase.create_draft",
    name: "Create purchase draft",
    effect: "draft_write",
    approval: "user_confirmation",
    enabled: true
  });
  assert.deepEqual(result.selectedCapabilityIds, []);
  assert.equal(result.executionAuthorized, false);
});

test("disabled-only matches are surfaced but never treated as available", () => {
  const input = catalog();
  input.capabilities = [input.capabilities[2]];
  const result = proposeCapabilityBindings(intent(), plan(), input);
  assert.equal(result.status, "unmatched");
  assert.equal(result.taskBindings[0].status, "disabled_only");
  assert.equal(result.taskBindings[0].candidates[0].enabled, false);
  assert.deepEqual(result.selectedCapabilityIds, []);
});

test("no intent match is reported without inventing a capability", () => {
  const input = catalog();
  input.capabilities = [input.capabilities[3]];
  const result = proposeCapabilityBindings(intent(), plan(), input);
  assert.equal(result.status, "unmatched");
  assert.equal(result.taskBindings[0].status, "no_candidate");
  assert.deepEqual(result.taskBindings[0].candidates, []);
});

test("clarification and unsupported intent cannot produce task bindings", () => {
  const clarificationIntent = intent({
    status: "needs_clarification",
    intent: "unknown",
    missingInformation: ["supplier"],
    clarificationQuestion: "Which supplier?"
  });
  const blocked = proposeCapabilityBindings(clarificationIntent, plan(), catalog());
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.reason, "intent_not_understood");
  assert.deepEqual(blocked.taskBindings, []);

  const clarificationPlan = plan({
    status: "needs_clarification",
    tasks: [],
    missingInformation: ["currency"],
    clarificationQuestion: "Which currency should be used?"
  });
  const waiting = proposeCapabilityBindings(intent(), clarificationPlan, catalog());
  assert.equal(waiting.status, "needs_clarification");
  assert.equal(waiting.reason, "task_plan_incomplete");
  assert.deepEqual(waiting.taskBindings, []);
});

test("rejects malformed plans, catalogs, and intent envelopes through their strict validators", () => {
  const extraPlanField = plan();
  extraPlanField.execute = true;
  assert.throws(() => proposeCapabilityBindings(intent(), extraPlanField, catalog()), /unsupported field/);

  const extraCapabilityField = catalog();
  extraCapabilityField.capabilities[0].authorized = true;
  assert.throws(() => proposeCapabilityBindings(intent(), plan(), extraCapabilityField), /unsupported field/);

  const invalidIntent = intent();
  invalidIntent.confidence = 2;
  assert.throws(() => proposeCapabilityBindings(invalidIntent, plan(), catalog()), /confidence/);
});

test("returns isolated proposal data and deterministic candidate ordering", () => {
  const sourceCatalog = catalog();
  const first = proposeCapabilityBindings(intent(), plan(), sourceCatalog);
  const second = proposeCapabilityBindings(intent(), plan(), sourceCatalog);
  assert.deepEqual(first, second);
  first.taskBindings[0].candidates[0].name = "tampered";
  assert.equal(sourceCatalog.capabilities[1].name, "Submit payment");
  assert.equal(second.taskBindings[0].candidates[0].name, "Submit payment");
});
