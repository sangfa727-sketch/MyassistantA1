import { isDeepStrictEqual } from "node:util";

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertExactKeys(value, allowed, label) {
  if (!isPlainRecord(value)) throw new TypeError(`${label} must be a plain object`);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new TypeError(`${label} contains an unsupported field`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) {
      throw new TypeError(`${label} must not contain accessor properties`);
    }
  }
}

export function validateEvaluationSuite(suite) {
  assertExactKeys(suite, ["id", "version", "cases"], "suite");
  if (typeof suite.id !== "string" || !ID_PATTERN.test(suite.id)) {
    throw new TypeError("suite.id is invalid");
  }
  if (typeof suite.version !== "string" || !VERSION_PATTERN.test(suite.version)) {
    throw new TypeError("suite.version must be semantic version text");
  }
  if (!Array.isArray(suite.cases) || suite.cases.length === 0) {
    throw new TypeError("suite.cases must be a non-empty array");
  }

  const seen = new Set();
  for (const item of suite.cases) {
    assertExactKeys(item, ["id", "input", "expected"], "case");
    if (typeof item.id !== "string" || !ID_PATTERN.test(item.id)) {
      throw new TypeError("case.id is invalid");
    }
    if (seen.has(item.id)) throw new TypeError("case ids must be unique");
    seen.add(item.id);
    if (!Object.hasOwn(item, "input") || !Object.hasOwn(item, "expected")) {
      throw new TypeError("each case requires input and expected values");
    }
  }
  return true;
}

export function runEvaluationSuite(suite, evaluate) {
  validateEvaluationSuite(suite);
  if (typeof evaluate !== "function") throw new TypeError("evaluate must be a function");

  const results = suite.cases.map(item => {
    try {
      // Isolate the fixture from adapter mutation so later cases and reruns stay deterministic.
      const input = structuredClone(item.input);
      const expected = structuredClone(item.expected);
      const actual = evaluate(input, item.id);
      if (actual !== null && (typeof actual === "object" || typeof actual === "function") &&
          typeof actual.then === "function") {
        throw new TypeError("evaluate must be synchronous; Promise results are not supported");
      }
      const passed = isDeepStrictEqual(actual, expected);
      return { id: item.id, status: passed ? "passed" : "failed", expected, actual };
    } catch (error) {
      return {
        id: item.id,
        status: "error",
        expected: item.expected,
        error: {
          name: error instanceof Error ? error.name : "Error",
          code: typeof error?.code === "string" ? error.code : null,
          message: error instanceof Error ? error.message : "Evaluation threw a non-Error value"
        }
      };
    }
  });

  const passed = results.filter(item => item.status === "passed").length;
  const failed = results.filter(item => item.status === "failed").length;
  const errors = results.filter(item => item.status === "error").length;
  return {
    suite: { id: suite.id, version: suite.version },
    summary: { total: results.length, passed, failed, errors, passRate: passed / results.length },
    results
  };
}
