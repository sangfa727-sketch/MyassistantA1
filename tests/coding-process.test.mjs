import test from "node:test";
import assert from "node:assert/strict";
import {
  CODING_PHASES,
  ESCALATION_CONDITIONS,
  SLICE_AUDIT_DIMENSIONS,
  canTransitionPhase,
  canTransitionSlice,
  getCodingPhase,
  nextCodingStep,
  sliceAuditGaps,
  validateSlice,
} from "../lib/coding-foundation/process.mjs";

test("process runs discuss to retrospective with human gates", () => {
  assert.deepEqual(
    CODING_PHASES.map((phase) => phase.id),
    ["discuss", "spec", "plan", "plan-approval", "build", "integration", "review", "merge-approval", "deploy", "verify", "retrospective"],
  );
  const gates = CODING_PHASES.filter((phase) => phase.gate).map((phase) => phase.id);
  assert.deepEqual(gates, ["plan-approval", "merge-approval", "deploy"]);
  for (const phase of CODING_PHASES) {
    assert.ok(phase.purpose.length > 30, phase.id);
    assert.ok(phase.outputs.length > 0, phase.id);
  }
});

test("phase transitions move forward or back to replan only", () => {
  assert.equal(canTransitionPhase("discuss", "spec"), true);
  assert.equal(canTransitionPhase("build", "integration"), true);
  assert.equal(canTransitionPhase("build", "plan"), true);
  assert.equal(canTransitionPhase("discuss", "build"), false);
  assert.equal(canTransitionPhase("build", "deploy"), false);
  assert.equal(canTransitionPhase("verify", "build"), false);
  assert.equal(getCodingPhase("nope"), null);
});

test("slice lifecycle loops through test/audit/fix until done", () => {
  assert.equal(canTransitionSlice("pending", "implementing"), true);
  assert.equal(canTransitionSlice("testing", "fixing"), true);
  assert.equal(canTransitionSlice("fixing", "testing"), true);
  assert.equal(canTransitionSlice("auditing", "done"), true);
  assert.equal(canTransitionSlice("pending", "done"), false);
  assert.equal(canTransitionSlice("done", "implementing"), false);
});

test("slice definition and audit completeness are enforced", () => {
  assert.deepEqual(
    validateSlice({ id: "s1", title: "Login", goal: "User signs in", acceptance: ["OTP works"], scope: ["auth UI", "auth API"] }),
    [],
  );
  assert.ok(validateSlice({ id: "s1" }).length >= 3);
  const fullPass = Object.fromEntries(SLICE_AUDIT_DIMENSIONS.map((d) => [d.id, "pass"]));
  assert.deepEqual(sliceAuditGaps(fullPass), []);
  assert.ok(sliceAuditGaps({ function: "pass" }).includes("security"));
  assert.ok(sliceAuditGaps(null).length === SLICE_AUDIT_DIMENSIONS.length);
});

test("next step keeps human at gates, autonomous inside build", () => {
  assert.equal(nextCodingStep({ phase: "plan-approval" }).needsHuman, true);
  assert.equal(
    nextCodingStep({ phase: "plan-approval", approvals: { "plan-approval": true } }).action,
    "build",
  );
  const building = nextCodingStep({
    phase: "build",
    slices: [
      { id: "s1", state: "done" },
      { id: "s2", state: "testing" },
    ],
  });
  assert.deepEqual([building.action, building.needsHuman], ["build-slice", false]);
  const blocked = nextCodingStep({ phase: "build", slices: [{ id: "s1", state: "blocked" }] });
  assert.deepEqual([blocked.action, blocked.needsHuman], ["escalate", true]);
  assert.equal(
    nextCodingStep({ phase: "build", slices: [{ id: "s1", state: "done" }] }).action,
    "integration",
  );
  assert.equal(nextCodingStep({ phase: "deploy" }).needsHuman, true);
  assert.ok(ESCALATION_CONDITIONS.length >= 8);
});
