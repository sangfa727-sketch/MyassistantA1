import test from "node:test";
import assert from "node:assert/strict";
import { runEvaluationSuite, validateEvaluationSuite } from "../lib/evaluation/core.mjs";

const suite = {
  id: "math.basic",
  version: "1.0.0",
  cases: [
    { id: "sum", input: { a: "1.20", b: "2.30" }, expected: "3.50" },
    { id: "zero", input: { a: "0", b: "0" }, expected: "0" }
  ]
};

test("evaluation suite validates stable identifiers and unique cases", () => {
  assert.equal(validateEvaluationSuite(suite), true);
  assert.throws(() => validateEvaluationSuite({ ...suite, cases: [...suite.cases, suite.cases[0]] }), /unique/);
  assert.throws(() => validateEvaluationSuite({ ...suite, version: "latest" }), /semantic version/);
});

test("evaluation runner produces deterministic pass/fail counts", () => {
  // Fixed fixture outputs test the runner contract without using floating-point math as an oracle.
  const report = runEvaluationSuite(suite, input => input.a === "1.20" ? "3.50" : "0.01");
  assert.deepEqual(report.summary, { total: 2, passed: 1, failed: 1, errors: 0, passRate: 0.5 });
  assert.equal(report.results[0].status, "passed");
  assert.equal(report.results[1].status, "failed");
});

test("evaluation runner records errors without aborting remaining cases", () => {
  const report = runEvaluationSuite(suite, input => {
    if (input.a === "1.20") throw Object.assign(new Error("fixture unavailable"), { code: "FIXTURE_ERROR" });
    return "0";
  });
  assert.equal(report.summary.errors, 1);
  assert.equal(report.summary.passed, 1);
  assert.equal(report.results[0].error.code, "FIXTURE_ERROR");
});


test("evaluation runner isolates fixture inputs from adapter mutation", () => {
  const mutableSuite = {
    id: "mutation.guard",
    version: "1.0.0",
    cases: [{ id: "mutate", input: { nested: { value: 1 } }, expected: { nested: { value: 1 } } }]
  };
  const report = runEvaluationSuite(mutableSuite, input => {
    input.nested.value = 2;
    return { nested: { value: 1 } };
  });
  assert.equal(report.results[0].status, "passed");
  assert.equal(mutableSuite.cases[0].input.nested.value, 1);
});

test("evaluation runner rejects async adapters as errors", () => {
  const report = runEvaluationSuite(suite, async () => "3.50");
  assert.equal(report.summary.errors, 2);
  assert.match(report.results[0].error.message, /synchronous/);
});

test("suite validation rejects accessors and unsupported properties", () => {
  const hostile = { id: "safe", version: "1.0.0", cases: [] };
  Object.defineProperty(hostile, "extra", { enumerable: true, value: true });
  assert.throws(() => validateEvaluationSuite(hostile), /unsupported field/);

  const accessor = { id: "safe", version: "1.0.0", cases: [] };
  Object.defineProperty(accessor, "id", { enumerable: true, get() { throw new Error("must not run"); } });
  assert.throws(() => validateEvaluationSuite(accessor), /accessor/);
});
