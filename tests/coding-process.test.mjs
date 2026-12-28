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

import {
  canAutoMerge,
  delegationStatus,
  isWithinDelegation,
  validateDelegationGrant,
} from "../lib/coding-foundation/process.mjs";

const hrGrant = {
  sector: "HR management",
  scope: ["hr"],
  completionCriteria: "attendance, leave, payroll screens working end to end with tests green",
  grantedBy: "user",
  autoMerge: true,
  autoDeploy: false,
};
const fullAudit = Object.fromEntries(SLICE_AUDIT_DIMENSIONS.map((d) => [d.id, "pass"]));

test("delegation grant must be scoped with completion criteria", () => {
  assert.deepEqual(validateDelegationGrant(hrGrant), []);
  assert.ok(validateDelegationGrant({ sector: "HR" }).length >= 3);
});

test("delegated sector auto-merges without repeated approval", () => {
  const slice = { id: "hr-attendance", area: "hr/attendance", state: "auditing" };
  assert.deepEqual(
    canAutoMerge(hrGrant, slice, fullAudit, { testsPass: true, ciPass: true }),
    { allowed: true, reason: "delegated sector, audit passed, tests and CI green" },
  );
  // Outside the sector, incomplete audit, or red tests still stop the merge.
  assert.equal(canAutoMerge(hrGrant, { area: "pos/checkout" }, fullAudit, { testsPass: true, ciPass: true }).allowed, false);
  assert.equal(canAutoMerge(hrGrant, slice, { function: "pass" }, { testsPass: true, ciPass: true }).allowed, false);
  assert.equal(canAutoMerge(hrGrant, slice, fullAudit, { testsPass: false, ciPass: true }).allowed, false);
  assert.equal(canAutoMerge({ ...hrGrant, autoMerge: false }, slice, fullAudit, { testsPass: true, ciPass: true }).allowed, false);
});

test("hard exclusions can never be delegated", () => {
  assert.equal(isWithinDelegation(hrGrant, { area: "hr/payroll" }), true);
  assert.equal(isWithinDelegation(hrGrant, { area: "hr/payroll", destructive: true }), false);
  assert.equal(isWithinDelegation(hrGrant, { area: "hr/payroll", spendsMoney: true }), false);
  assert.equal(isWithinDelegation(hrGrant, { area: "hr/payroll", handlesSecrets: true }), false);
  assert.equal(isWithinDelegation(hrGrant, { area: "hr/payroll", widensScope: true }), false);
  assert.equal(isWithinDelegation(hrGrant, { area: "inventory" }), false);
});

test("delegated work runs to completion, escalating only when blocked", () => {
  assert.equal(
    delegationStatus(hrGrant, { slices: [{ id: "a", state: "testing" }] }).state,
    "working",
  );
  assert.equal(
    delegationStatus(hrGrant, { slices: [{ id: "a", state: "blocked" }] }).state,
    "escalate",
  );
  assert.equal(
    delegationStatus(hrGrant, {
      slices: [{ id: "a", state: "done" }],
      integrationVerified: true,
      completionCriteriaMet: true,
    }).state,
    "complete",
  );
});

import { classifyFailure, FAILURE_RECOVERY_POLICY } from "../lib/coding-foundation/process.mjs";

test("CI/test/audit failures are self-fixed, not escalated", () => {
  assert.equal(classifyFailure({ kind: "ci" }).action, "self-fix");
  assert.equal(classifyFailure({ kind: "test", fixAttempts: 1 }).action, "self-fix");
  assert.equal(classifyFailure({ kind: "audit" }).action, "self-fix");
  assert.ok(FAILURE_RECOVERY_POLICY.selfFixable.length >= 6);
  assert.ok(FAILURE_RECOVERY_POLICY.loop.length >= 5);
});

test("only human-only blockers escalate", () => {
  assert.equal(classifyFailure({ needsHumanAccess: true }).action, "escalate");
  assert.equal(classifyFailure({ destructive: true }).action, "escalate");
  assert.equal(classifyFailure({ spendsMoney: true }).action, "escalate");
  assert.equal(classifyFailure({ outsideScope: true }).action, "escalate");
  assert.equal(
    classifyFailure({ fixAttempts: 3, sameRootCause: true }).action,
    "escalate",
  );
  // Three attempts on different causes still continues autonomously.
  assert.equal(
    classifyFailure({ fixAttempts: 3, sameRootCause: false }).action,
    "self-fix",
  );
});
