import test from "node:test";
import assert from "node:assert/strict";
import { validateCapabilityCatalog } from "../lib/work-assistant/capability-catalog-contract.mjs";

function catalog() {
  return {
    version: 1,
    capabilities: [
      {
        id: "inventory.read",
        name: "Read inventory",
        description: "Read inventory quantities within the caller's authorized scope.",
        intents: ["information", "business_analysis"],
        effect: "read_only",
        approval: "none",
        enabled: true
      },
      {
        id: "purchase.create_draft",
        name: "Prepare purchase draft",
        description: "Prepare a purchase draft without submitting it.",
        intents: ["planning", "transaction"],
        effect: "draft_write",
        approval: "user_confirmation",
        enabled: true
      },
      {
        id: "payment.submit",
        name: "Submit payment",
        description: "Submit a payment after all independent authorization checks.",
        intents: ["transaction"],
        effect: "financial_action",
        approval: "elevated_confirmation",
        enabled: false
      }
    ]
  };
}

test("accepts a valid catalog and returns isolated normalized entries", () => {
  const input = catalog();
  const result = validateCapabilityCatalog(input);
  assert.deepEqual(result, input);
  assert.notEqual(result, input);
  assert.notEqual(result.capabilities, input.capabilities);
  assert.notEqual(result.capabilities[0], input.capabilities[0]);
  assert.notEqual(result.capabilities[0].intents, input.capabilities[0].intents);
  result.capabilities[0].intents.push("research");
  assert.equal(input.capabilities[0].intents.includes("research"), false);
});

test("rejects unknown fields, unsupported versions, and duplicate capability IDs", () => {
  const extra = catalog();
  extra.capabilities[0].execute = true;
  assert.throws(() => validateCapabilityCatalog(extra), /unsupported field/);
  const wrongVersion = catalog();
  wrongVersion.version = 2;
  assert.throws(() => validateCapabilityCatalog(wrongVersion), /version must be 1/);
  const duplicate = catalog();
  duplicate.capabilities[1].id = duplicate.capabilities[0].id;
  assert.throws(() => validateCapabilityCatalog(duplicate), /IDs must be unique/);
});

test("enforces effect-to-approval invariants", () => {
  const readNeedsApproval = catalog();
  readNeedsApproval.capabilities[0].approval = "user_confirmation";
  assert.throws(() => validateCapabilityCatalog(readNeedsApproval), /read_only capabilities/);

  const writeWithoutApproval = catalog();
  writeWithoutApproval.capabilities[1].approval = "none";
  assert.throws(() => validateCapabilityCatalog(writeWithoutApproval), /require an explicit approval/);

  const paymentWithWeakApproval = catalog();
  paymentWithWeakApproval.capabilities[2].approval = "user_confirmation";
  assert.throws(() => validateCapabilityCatalog(paymentWithWeakApproval), /require elevated confirmation/);

  const destructive = catalog();
  destructive.capabilities[1].effect = "destructive";
  assert.throws(() => validateCapabilityCatalog(destructive), /require elevated confirmation/);
});

test("rejects invalid intents, empty intent lists, and invalid enabled values", () => {
  const invalidIntent = catalog();
  invalidIntent.capabilities[0].intents = ["unknown"];
  assert.throws(() => validateCapabilityCatalog(invalidIntent), /supported, unique intents/);
  const emptyIntents = catalog();
  emptyIntents.capabilities[0].intents = [];
  assert.throws(() => validateCapabilityCatalog(emptyIntents), /supported, unique intents/);
  const invalidEnabled = catalog();
  invalidEnabled.capabilities[0].enabled = "true";
  assert.throws(() => validateCapabilityCatalog(invalidEnabled), /must be boolean/);
});

test("rejects sparse arrays, duplicate intent values, and accessors without invoking them", () => {
  const sparse = catalog();
  sparse.capabilities[0].intents = new Array(1);
  assert.throws(() => validateCapabilityCatalog(sparse), /dense data array/);
  const duplicateIntent = catalog();
  duplicateIntent.capabilities[0].intents = ["information", "information"];
  assert.throws(() => validateCapabilityCatalog(duplicateIntent), /must be unique/);

  let invoked = false;
  const accessor = catalog();
  Object.defineProperty(accessor.capabilities[0], "name", {
    enumerable: true,
    get() { invoked = true; return "unexpected"; }
  });
  assert.throws(() => validateCapabilityCatalog(accessor), /accessor properties/);
  assert.equal(invoked, false);
});

test("enforces catalog size limits and treats enabled as descriptive metadata only", () => {
  const tooMany = catalog();
  tooMany.capabilities = Array.from({ length: 101 }, (_, index) => ({
    id: `capability-${index}`,
    name: "Read data",
    description: "Read data.",
    intents: ["information"],
    effect: "read_only",
    approval: "none",
    enabled: true
  }));
  assert.throws(() => validateCapabilityCatalog(tooMany), /at most 100 items/);

  const disabled = catalog();
  disabled.capabilities[0].enabled = false;
  const result = validateCapabilityCatalog(disabled);
  assert.equal(result.capabilities[0].enabled, false);
  assert.equal(Object.hasOwn(result.capabilities[0], "authorized"), false);
  assert.equal(Object.hasOwn(result.capabilities[0], "execute"), false);
});
