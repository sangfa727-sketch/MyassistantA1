import { Decimal, MathFoundationError } from "./decimal.mjs";

const fail = (code, message) => { throw new MathFoundationError(code, message); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const freeze = value => Object.freeze(value);
const decimal = (value, field, allowZero = false) => {
  let parsed;
  try {
    if (typeof value === "number" && !Number.isSafeInteger(value)) fail("UNSAFE_FX_RISK_ADMISSION_NUMBER", field + " must be a decimal string unless it is a safe integer.");
    parsed = Decimal.from(value);
  } catch (error) {
    if (error instanceof MathFoundationError && error.code !== "INVALID_DECIMAL") throw error;
    fail("INVALID_FX_RISK_ADMISSION_AMOUNT", field + " must be a valid decimal.");
  }
  if (allowZero ? parsed.compare("0") < 0 : parsed.compare("0") <= 0) {
    fail("INVALID_FX_RISK_ADMISSION_AMOUNT", field + (allowZero ? " cannot be negative." : " must be greater than zero."));
  }
  return parsed;
};
const count = (value, field) => {
  if (!Number.isSafeInteger(value) || value < 0) fail("INVALID_FX_RISK_ADMISSION_COUNT", field + " must be a non-negative safe integer.");
  return value;
};
const AMOUNT_FIELDS = ["openRiskAmount", "reservedRiskAmount", "proposedRiskAmount", "maxAggregateRiskAmount"];
const INPUT_FIELDS = new Set([
  "accountId", "expectedAccountId", "accountCurrency", "riskAmountsCurrency", "snapshotCapturedAtMs", "nowMs", "maxSnapshotAgeMs",
  "riskGate", "openRiskAmount", "reservedRiskAmount", "proposedRiskAmount",
  "maxAggregateRiskAmount", "openPositions", "reservedPositions", "maxOpenPositions"
]);

/**
 * Deterministic, fail-closed admission check over trusted runtime snapshots.
 * It does not create reservations or provide cross-process concurrency control.
 * Call only inside a trusted transaction/serialized admission boundary.
 */
export function evaluateFxRiskAdmission(input = {}) {
  if (!plain(input)) fail("INVALID_FX_RISK_ADMISSION_INPUT", "Input must be a plain object.");
  for (const key of Object.keys(input)) if (!INPUT_FIELDS.has(key)) fail("UNEXPECTED_FX_RISK_ADMISSION_FIELD", "Unexpected field: " + key + ".");
  for (const key of INPUT_FIELDS) if (!Object.hasOwn(input, key) || input[key] === undefined) {
    fail("MISSING_FX_RISK_ADMISSION_FIELD", "Missing required field: " + key + ".");
  }
  if (typeof input.accountId !== "string" || input.accountId.length < 1 || input.accountId.length > 128 ||
      typeof input.expectedAccountId !== "string" || input.expectedAccountId.length < 1 || input.expectedAccountId.length > 128) {
    fail("INVALID_FX_RISK_ADMISSION_ACCOUNT", "Account identifiers must be non-empty strings up to 128 characters.");
  }
  for (const key of ["accountCurrency", "riskAmountsCurrency"]) {
    if (typeof input[key] !== "string" || !/^[A-Z]{3}$/.test(input[key])) {
      fail("INVALID_FX_RISK_ADMISSION_CURRENCY", key + " must be an uppercase three-letter currency code.");
    }
  }
  for (const key of ["snapshotCapturedAtMs", "nowMs", "maxSnapshotAgeMs"]) {
    if (!Number.isSafeInteger(input[key]) || input[key] < 0) fail("INVALID_FX_RISK_ADMISSION_TIME", key + " must be a non-negative safe integer in epoch milliseconds.");
  }
  if (input.maxSnapshotAgeMs === 0) fail("INVALID_FX_RISK_ADMISSION_TIME", "maxSnapshotAgeMs must be greater than zero.");
  if (!plain(input.riskGate) || typeof input.riskGate.allowNewTrades !== "boolean" ||
      !["clear", "warning", "blocked"].includes(input.riskGate.status)) {
    fail("INVALID_FX_RISK_ADMISSION_GATE", "riskGate must be a trusted risk-gate result with a valid status and allowNewTrades flag.");
  }
  const amounts = Object.fromEntries(AMOUNT_FIELDS.map(key => [key, decimal(input[key], key, key === "openRiskAmount" || key === "reservedRiskAmount")]));
  const openPositions = count(input.openPositions, "openPositions");
  const reservedPositions = count(input.reservedPositions, "reservedPositions");
  const maxOpenPositions = count(input.maxOpenPositions, "maxOpenPositions");
  if (maxOpenPositions === 0) fail("INVALID_FX_RISK_ADMISSION_COUNT", "maxOpenPositions must be greater than zero.");

  const projectedRiskAmount = amounts.openRiskAmount.add(amounts.reservedRiskAmount).add(amounts.proposedRiskAmount);
  const projectedOpenPositions = openPositions + reservedPositions + 1;
  if (!Number.isSafeInteger(projectedOpenPositions)) fail("INVALID_FX_RISK_ADMISSION_COUNT", "Projected open position count exceeds the safe integer range.");
  const snapshotAgeMs = input.nowMs - input.snapshotCapturedAtMs;
  const checks = [
    {
      key: "currency-consistency",
      state: input.accountCurrency === input.riskAmountsCurrency ? "clear" : "blocked",
      detail: input.accountCurrency === input.riskAmountsCurrency ?
        "All risk amounts and the aggregate limit use the account base currency." :
        "Risk amount currency differs from account base currency; conversion is required before admission."
    },
    {
      key: "account-scope",
      state: input.accountId === input.expectedAccountId ? "clear" : "blocked",
      detail: input.accountId === input.expectedAccountId ? "Snapshot account matches the trusted request account." : "Account scope mismatch; cross-account admission is denied."
    },
    {
      key: "snapshot-freshness",
      state: snapshotAgeMs < 0 || snapshotAgeMs > input.maxSnapshotAgeMs ? "blocked" : "clear",
      detail: snapshotAgeMs < 0 ? "Snapshot timestamp is in the future." :
        snapshotAgeMs > input.maxSnapshotAgeMs ? "Snapshot exceeds the configured maximum age." : "Snapshot is within the configured freshness window."
    },
    {
      key: "paper-risk-gate",
      state: input.riskGate.status === "clear" && input.riskGate.allowNewTrades === true ? "clear" : "blocked",
      detail: input.riskGate.status === "clear" && input.riskGate.allowNewTrades === true ?
        "The upstream paper risk gate permits new trades." : "Upstream risk gate is warning, blocked, or does not permit new trades."
    },
    {
      key: "aggregate-risk-budget",
      state: projectedRiskAmount.compare(amounts.maxAggregateRiskAmount) <= 0 ? "clear" : "blocked",
      detail: "Projected open, reserved and proposed risk must not exceed the aggregate risk budget."
    },
    {
      key: "open-position-capacity",
      state: projectedOpenPositions <= maxOpenPositions ? "clear" : "blocked",
      detail: "Open positions, active reservations and this proposed position must fit the position limit."
    }
  ].map(freeze);
  const allowed = checks.every(check => check.state === "clear");
  return freeze({
    ok: true,
    version: "1.41.0",
    method: "trusted-snapshot-fail-closed-fx-risk-admission",
    decision: allowed ? "allow" : "deny",
    allowNewTrade: allowed,
    requiresOperatorReview: !allowed,
    accountId: input.accountId,
    accountCurrency: input.accountCurrency,
    riskAmountsCurrency: input.riskAmountsCurrency,
    snapshotAgeMs: Math.max(0, snapshotAgeMs),
    risk: freeze({
      openRiskAmount: amounts.openRiskAmount.toString(),
      reservedRiskAmount: amounts.reservedRiskAmount.toString(),
      proposedRiskAmount: amounts.proposedRiskAmount.toString(),
      projectedRiskAmount: projectedRiskAmount.toString(),
      maxAggregateRiskAmount: amounts.maxAggregateRiskAmount.toString(),
      projectedOpenPositions,
      maxOpenPositions
    }),
    checks: freeze(checks),
    methodology: freeze({
      arithmetic: "Exact Decimal arithmetic; projected risk includes open, reserved and proposed risk. All amounts and limits must be denominated in accountCurrency; this evaluator does not perform FX conversion.",
      currency: "Currency codes must use uppercase three-letter syntax; the caller must validate membership in its approved ISO-4217 registry. riskAmountsCurrency must equal the trusted accountCurrency or admission is denied.",
      freshness: "Snapshot age is measured in epoch milliseconds; future or over-age snapshots are denied.",
      policy: "Every check must be clear. Account mismatch, stale state, upstream warning/block, or exhausted capacity denies admission.",
      concurrency: "This evaluator is pure and does not reserve capacity. The caller must execute read-check-reserve atomically using a database transaction, compare-and-swap, or single-writer queue scoped to the authenticated account.",
      trustBoundary: "accountId, expectedAccountId, accountCurrency, riskAmountsCurrency, timestamps, riskGate, open risk and reservation totals must come from trusted server-side state, never directly from an untrusted client request."
    }),
    limitations: "No persistence, reservation token, rollback, FX conversion, broker integration or order execution. Not safe as a standalone concurrency-control mechanism."
  });
}
