// Coding process — how A1 turns a project conversation into finished
// software without the human prompting every step.
//
// Agreed flow (2026-12-29):
//   discuss -> spec -> plan slices -> HUMAN approves plan
//   -> autonomous slice loop (implement -> test -> self-audit -> fix)
//   -> integration -> review/PR -> HUMAN approves merge
//   -> deploy -> HUMAN approves production steps -> verify -> retrospective
//
// The human enters at decision gates only. Inside the slice loop A1 works
// autonomously, escalating only on defined stop conditions. Rules and
// evaluation are separate layers designed later; this module is the
// process contract and its state machine.

export const CODING_PROCESS_VERSION = 1;

// Ordered project phases. `gate: "human"` phases cannot be passed without
// explicit human approval evidence.
export const CODING_PHASES = Object.freeze([
  {
    id: "discuss",
    title: "Discuss and decide",
    purpose:
      "Understand the project with the human: goal, users, scope, non-goals, constraints, success criteria. Ask only questions whose answers change the design.",
    outputs: ["goal statement", "scope and non-goals", "constraints", "open questions resolved"],
    gate: null,
  },
  {
    id: "spec",
    title: "Specification",
    purpose:
      "Write the agreed design: architecture, data model, API/UI contracts, security model, technology choices with reasons, risks.",
    outputs: ["architecture", "data model", "contracts", "security model", "risk list"],
    gate: null,
  },
  {
    id: "plan",
    title: "Slice plan",
    purpose:
      "Break the spec into small vertical slices ordered by usable user path: each slice is independently testable and leaves the system working.",
    outputs: ["ordered slices", "slice acceptance criteria", "dependencies", "estimates as ranges"],
    gate: null,
  },
  {
    id: "plan-approval",
    title: "Human approves the plan",
    purpose:
      "The human reviews spec and slice plan once. After approval A1 executes without per-step prompting.",
    outputs: ["approval evidence"],
    gate: "human",
  },
  {
    id: "build",
    title: "Autonomous slice loop",
    purpose:
      "For each slice in order: implement, write/run tests, self-audit (security, scope, structure, bugs, performance, UI/UX), fix findings, record evidence, then move to the next slice.",
    outputs: ["working slices", "test evidence", "audit records", "progress reports"],
    gate: null,
  },
  {
    id: "integration",
    title: "Integration and hardening",
    purpose:
      "Connect slices end to end, run full test suite and end-to-end paths, check error/empty/offline states, performance and accessibility.",
    outputs: ["end-to-end verification", "hardening fixes"],
    gate: null,
  },
  {
    id: "review",
    title: "Review and pull request",
    purpose:
      "Present the change as a reviewable PR: what changed, why, test evidence, screenshots for UI, known limitations stated honestly.",
    outputs: ["pull request", "review summary"],
    gate: null,
  },
  {
    id: "merge-approval",
    title: "Human approves merge",
    purpose: "The human decides merge. Approval to build is not approval to merge.",
    outputs: ["merge approval evidence"],
    gate: "human",
  },
  {
    id: "deploy",
    title: "Deploy",
    purpose:
      "Ship through the project's pipeline with migrations and configuration in the correct environment, verified before applying.",
    outputs: ["deployed build", "migration record"],
    gate: "human-production",
  },
  {
    id: "verify",
    title: "Verify in the real world",
    purpose:
      "Confirm the deployed system works for real users on real devices; merged is not live, live is not device-verified.",
    outputs: ["live verification", "device verification"],
    gate: null,
  },
  {
    id: "retrospective",
    title: "Retrospective and knowledge update",
    purpose:
      "Record what was learned, update the coding foundation and project memory, note follow-ups and deferred scope.",
    outputs: ["lessons", "follow-up list"],
    gate: null,
  },
]);

const PHASE_INDEX = new Map(CODING_PHASES.map((phase, index) => [phase.id, index]));

// Slice lifecycle inside the build phase.
export const SLICE_STATES = Object.freeze([
  "pending",
  "implementing",
  "testing",
  "auditing",
  "fixing",
  "done",
  "blocked",
]);

const SLICE_TRANSITIONS = Object.freeze({
  pending: ["implementing", "blocked"],
  implementing: ["testing", "blocked"],
  testing: ["auditing", "fixing", "blocked"],
  auditing: ["fixing", "done", "blocked"],
  fixing: ["testing", "blocked"],
  done: [],
  blocked: ["pending", "implementing"],
});

// Self-audit dimensions checked for every slice before it may be done.
export const SLICE_AUDIT_DIMENSIONS = Object.freeze([
  { id: "function", question: "Does every changed control/path actually perform its action end to end?" },
  { id: "scope", question: "Did the slice stay inside its approved scope, with no unrelated changes?" },
  { id: "security", question: "Auth/authorization enforced server-side, input validated, no secrets or injection/XSS holes?" },
  { id: "data", question: "Money/stock/ledger invariants hold under concurrency; migrations safe and reversible in plan?" },
  { id: "structure", question: "Code fits the architecture, names are clear, no copy-paste divergence?" },
  { id: "bugs", question: "Edge, error, empty and offline states handled; regression test for fixed bugs?" },
  { id: "performance", question: "No accidental N+1, unbounded queries, heavy bundles or layout thrash introduced?" },
  { id: "ui-ux", question: "Premium, compact, consistent; overlays never block content; one tap does only its own action?" },
  { id: "tests", question: "Unit/integration/E2E evidence recorded; CI green; device check noted where UI changed?" },
]);

// Conditions where autonomous work must stop and escalate to the human
// instead of guessing.
export const ESCALATION_CONDITIONS = Object.freeze([
  "requirement ambiguity that changes architecture, data model or cost",
  "destructive or irreversible action (delete data, drop tables, force-push)",
  "production migration, deploy or configuration change",
  "spending money, signing up for services, or contacting third parties",
  "security-sensitive decision (auth model, permissions, secrets handling)",
  "scope growth beyond the approved plan",
  "repeated failure: same slice fails audit/test cycle three times",
  "missing access, credentials or environment the human must provide",
  "conflict between the plan and newly discovered facts about the codebase",
]);

export function getCodingPhase(phaseId) {
  return CODING_PHASES.find((phase) => phase.id === phaseId) ?? null;
}

// A project may only move forward one phase at a time, except returning to
// discuss/spec/plan when new facts invalidate earlier decisions.
export function canTransitionPhase(fromId, toId) {
  const from = PHASE_INDEX.get(fromId);
  const to = PHASE_INDEX.get(toId);
  if (from === undefined || to === undefined || from === to) return false;
  if (to === from + 1) return true;
  const replanTargets = ["discuss", "spec", "plan"];
  return replanTargets.includes(toId) && from > PHASE_INDEX.get("plan");
}

export function canTransitionSlice(fromState, toState) {
  return (SLICE_TRANSITIONS[fromState] ?? []).includes(toState);
}

// Validate a slice definition before it enters the build loop.
export function validateSlice(slice) {
  const problems = [];
  if (!slice || typeof slice !== "object") return ["slice must be an object"];
  if (!slice.id) problems.push("slice needs an id");
  if (!slice.title) problems.push("slice needs a title");
  if (!slice.goal) problems.push("slice needs a user-visible goal");
  if (!Array.isArray(slice.acceptance) || slice.acceptance.length === 0) {
    problems.push("slice needs acceptance criteria");
  }
  if (!Array.isArray(slice.scope) || slice.scope.length === 0) {
    problems.push("slice needs an explicit scope");
  }
  if (slice.state !== undefined && !SLICE_STATES.includes(slice.state)) {
    problems.push(`unknown slice state: ${slice.state}`);
  }
  return problems;
}

// A slice may be marked done only when every audit dimension has a
// recorded pass. Returns the missing/failed dimensions.
export function sliceAuditGaps(auditRecord) {
  const gaps = [];
  for (const dimension of SLICE_AUDIT_DIMENSIONS) {
    const result = auditRecord?.[dimension.id];
    if (result !== "pass") gaps.push(dimension.id);
  }
  return gaps;
}

// Given project state, what happens next — and does it need the human?
export function nextCodingStep(project) {
  const phase = getCodingPhase(project?.phase);
  if (!phase) return { action: "discuss", needsHuman: true, reason: "unknown phase; start by discussing" };

  if (phase.gate === "human" && !project.approvals?.[phase.id]) {
    return { action: phase.id, needsHuman: true, reason: "waiting for human approval" };
  }
  if (phase.gate === "human-production" && !project.approvals?.[phase.id]) {
    return { action: phase.id, needsHuman: true, reason: "production step needs explicit human approval" };
  }
  if (phase.id === "build") {
    const slices = Array.isArray(project.slices) ? project.slices : [];
    const blocked = slices.find((slice) => slice.state === "blocked");
    if (blocked) {
      return { action: "escalate", needsHuman: true, reason: `slice blocked: ${blocked.id}` };
    }
    const active = slices.find((slice) => slice.state !== "done");
    if (active) {
      return { action: "build-slice", needsHuman: false, reason: `continue slice ${active.id} (${active.state ?? "pending"})` };
    }
    return { action: "integration", needsHuman: false, reason: "all slices done" };
  }
  const next = CODING_PHASES[PHASE_INDEX.get(phase.id) + 1];
  if (!next) return { action: "complete", needsHuman: false, reason: "project cycle complete" };
  return {
    action: next.id,
    needsHuman: next.gate !== null,
    reason: `advance to ${next.title}`,
  };
}

// Delegated autonomy — the human is sometimes busy and delegates a whole
// sector end to end ("HR management ပြီးအောင်လုပ်"): one grant of
// permission, then A1 works and merges slice by slice inside that sector
// until it is completely finished, without asking approval repeatedly.
//
// A delegation grant is explicit, scoped and recorded. Inside the grant,
// plan/merge gates are pre-approved. Outside the grant, normal gates
// apply. Hard exclusions can never be delegated away.
export const DELEGATION_HARD_EXCLUSIONS = Object.freeze([
  "destructive or irreversible data actions (delete/drop/force-push)",
  "spending money or signing up for paid services",
  "handling or revealing secrets, passwords or private keys",
  "work outside the granted sector/scope",
  "changing the grant itself or widening its scope",
]);

export function validateDelegationGrant(grant) {
  const problems = [];
  if (!grant || typeof grant !== "object") return ["grant must be an object"];
  if (!grant.sector) problems.push("grant needs a sector (the delegated area, e.g. HR management)");
  if (!Array.isArray(grant.scope) || grant.scope.length === 0) {
    problems.push("grant needs an explicit scope list");
  }
  if (!grant.completionCriteria) {
    problems.push("grant needs completion criteria: what 'finished' means");
  }
  if (!grant.grantedBy) problems.push("grant needs grantedBy (who delegated)");
  if (grant.autoMerge !== undefined && typeof grant.autoMerge !== "boolean") {
    problems.push("autoMerge must be a boolean");
  }
  if (grant.autoDeploy !== undefined && typeof grant.autoDeploy !== "boolean") {
    problems.push("autoDeploy must be a boolean");
  }
  return problems;
}

// Is this action inside the delegated sector and free of hard exclusions?
export function isWithinDelegation(grant, action) {
  if (validateDelegationGrant(grant).length > 0) return false;
  if (!action || typeof action !== "object") return false;
  if (action.destructive || action.spendsMoney || action.handlesSecrets) return false;
  if (action.widensScope) return false;
  const area = String(action.area ?? "");
  return grant.scope.some(
    (entry) => area === entry || area.startsWith(`${entry}/`) || area.startsWith(`${entry}:`),
  );
}

// May A1 merge this slice without asking again? Only under a valid grant
// with autoMerge, inside scope, slice audit fully passed, tests green.
export function canAutoMerge(grant, slice, auditRecord, evidence) {
  if (!grant?.autoMerge) return { allowed: false, reason: "no auto-merge delegation" };
  if (!isWithinDelegation(grant, { area: slice?.area })) {
    return { allowed: false, reason: "slice is outside the delegated sector" };
  }
  const gaps = sliceAuditGaps(auditRecord);
  if (gaps.length > 0) {
    return { allowed: false, reason: `audit incomplete: ${gaps.join(", ")}` };
  }
  if (evidence?.testsPass !== true) return { allowed: false, reason: "tests not green" };
  if (evidence?.ciPass !== true) return { allowed: false, reason: "CI not green" };
  return { allowed: true, reason: "delegated sector, audit passed, tests and CI green" };
}

// Delegated completion: sector finished only when every slice is done,
// integration verified, and completion criteria recorded as met. A1 then
// reports once, completely, instead of asking at every step.
export function delegationStatus(grant, project) {
  const problems = validateDelegationGrant(grant);
  if (problems.length > 0) return { state: "invalid", problems };
  const slices = Array.isArray(project?.slices) ? project.slices : [];
  const blocked = slices.filter((slice) => slice.state === "blocked");
  if (blocked.length > 0) {
    return { state: "escalate", reason: `blocked slices: ${blocked.map((s) => s.id).join(", ")}` };
  }
  const remaining = slices.filter((slice) => slice.state !== "done");
  if (remaining.length > 0) {
    return { state: "working", remaining: remaining.map((s) => s.id), needsHuman: false };
  }
  if (project?.integrationVerified !== true) {
    return { state: "working", remaining: ["integration"], needsHuman: false };
  }
  if (project?.completionCriteriaMet !== true) {
    return { state: "working", remaining: ["completion-criteria"], needsHuman: false };
  }
  return { state: "complete", needsHuman: false, report: "sector finished end to end; report once" };
}

// Failure recovery — inside an approved plan or delegated sector, failure
// is normal work, not a reason to stop and ask. CI red, tests failing,
// audit findings, build errors, merge conflicts: A1 diagnoses the root
// cause, fixes it, re-runs the checks and continues until the project or
// sector is finished. The human is asked only when the blocker genuinely
// needs a human (access, credentials, money, destructive approval,
// decisions outside the granted scope).
export const FAILURE_RECOVERY_POLICY = Object.freeze({
  principle:
    "Failure inside approved scope is A1's job to fix, not the human's job to prompt through.",
  selfFixable: Object.freeze([
    "CI failure (build, lint, typecheck, test)",
    "failing unit/integration/E2E tests",
    "self-audit findings in any of the 9 dimensions",
    "merge conflicts inside the delegated sector",
    "flaky tests: quarantine with a tracked fix, never silently ignore",
    "dependency/version breakage with a safe upgrade or pin",
    "UI defects found in verification (layout, overlay, state bugs)",
    "performance regressions with an identifiable cause",
  ]),
  loop: Object.freeze([
    "read the actual failure output before changing anything",
    "reproduce locally where possible",
    "identify root cause, not just the symptom",
    "apply the smallest correct fix inside scope",
    "re-run the failing check plus the surrounding suite",
    "record what failed, why, and how it was fixed",
    "continue with the next slice; do not wait for applause",
  ]),
  escalateOnlyWhen: Object.freeze([
    "human-only access: credentials, accounts, devices, approvals outside the grant",
    "destructive/irreversible action or production step not covered by the grant",
    "spending money or third-party commitments",
    "decision that changes scope, architecture or cost beyond the grant",
    "same root cause survives three distinct fix attempts (report evidence, ask direction)",
  ]),
});

// Classify a failure: fix it autonomously, or escalate to the human?
export function classifyFailure(failure) {
  if (!failure || typeof failure !== "object") {
    return { action: "self-fix", reason: "unspecified failure defaults to diagnose first" };
  }
  if (failure.needsHumanAccess) {
    return { action: "escalate", reason: "needs human-only access or credentials" };
  }
  if (failure.destructive || failure.spendsMoney || failure.outsideScope) {
    return { action: "escalate", reason: "outside delegated authority" };
  }
  if ((failure.fixAttempts ?? 0) >= 3 && failure.sameRootCause) {
    return {
      action: "escalate",
      reason: "same root cause survived three fix attempts; report evidence and ask direction",
    };
  }
  return {
    action: "self-fix",
    reason: "diagnose root cause, fix inside scope, re-run checks, continue",
  };
}
