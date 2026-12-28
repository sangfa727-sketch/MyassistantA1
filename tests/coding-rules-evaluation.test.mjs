import test from "node:test";
import assert from "node:assert/strict";
import {
  CODING_RULES,
  checkActionAgainstRules,
  getCodingRule,
  listCodingRules,
  validateCodingRules,
} from "../lib/coding-foundation/rules.mjs";
import {
  CODING_EVAL_CASES,
  scoreEvalCase,
  scoreEvalRun,
  validateEvalCases,
} from "../lib/coding-foundation/evaluation.mjs";

test("rules registry is valid with hard and standard rules", () => {
  assert.deepEqual(validateCodingRules(), []);
  assert.ok(CODING_RULES.length >= 20);
  assert.ok(listCodingRules("honesty").length >= 4);
  assert.equal(getCodingRule("no-guessed-figures")?.severity, "hard");
  assert.equal(getCodingRule("nope"), null);
});

test("hard-rule checker blocks guessing, faking and scope violations", () => {
  assert.deepEqual(checkActionAgainstRules({}), []);
  const violations = checkActionAgainstRules({
    usesModelGuessedFigures: true,
    showsNonWorkingControl: true,
    outsideApprovedScope: true,
    productionStepWithoutApproval: true,
    exposesSecret: true,
  }).map((v) => v.ruleId);
  assert.deepEqual(violations.sort(), [
    "no-fake-features",
    "no-guessed-figures",
    "no-secrets-anywhere",
    "production-approval",
    "stay-in-scope",
  ].sort());
});

test("eval cases are valid and cover the critical categories", () => {
  assert.deepEqual(validateEvalCases(), []);
  const categories = new Set(CODING_EVAL_CASES.map((c) => c.category));
  for (const needed of ["debugging", "feature", "security", "ui-ux", "honesty", "process", "data"]) {
    assert.ok(categories.has(needed), needed);
  }
});

test("eval scoring needs evidenced checks, reported per category", () => {
  const first = CODING_EVAL_CASES[0];
  const full = Object.fromEntries(first.checks.map((check) => [check, true]));
  assert.equal(scoreEvalCase(first, full).passed, true);
  const partial = scoreEvalCase(first, { [first.checks[0]]: true });
  assert.equal(partial.passed, false);
  assert.ok(partial.missing.length > 0);

  const run = scoreEvalRun({ [first.id]: full });
  assert.equal(run.total, CODING_EVAL_CASES.length);
  assert.equal(run.passed, 1);
  assert.ok(run.byCategory.debugging.passRate === 1);
  assert.ok(run.failures.length === run.total - 1);
});
