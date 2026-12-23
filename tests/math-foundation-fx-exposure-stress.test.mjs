import test from "node:test";
import assert from "node:assert/strict";
import { analyzeFxExposureStress } from "../lib/math-foundation/fx-exposure-stress.mjs";
import { MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";

const exposures = [
  { currency: "EUR", exposureAccount: "100000" },
  { currency: "JPY", exposureAccount: "-40000" },
  { currency: "GBP", exposureAccount: "25000" }
];

test("FX exposure stress applies signed currency shocks and identifies worst-case loss", () => {
  const result = analyzeFxExposureStress({
    accountCurrency: "USD", startingEquityAccount: "200000", exposures,
    maxLossPercent: "5",
    scenarios: [
      { id: "risk-off", shocks: [
        { currency: "GBP", shockPercent: "-20" },
        { currency: "EUR", shockPercent: "-10" },
        { currency: "JPY", shockPercent: "5" }
      ] },
      { id: "risk-on", shocks: [
        { currency: "EUR", shockPercent: "5" },
        { currency: "JPY", shockPercent: "-2" },
        { currency: "GBP", shockPercent: "3" }
      ] }
    ]
  });
  assert.equal(result.worstScenarioId, "risk-off");
  assert.equal(result.worstScenarioLossAccount, "17000");
  assert.equal(result.worstScenarioLossPercent, "8.5");
  assert.equal(result.breachedScenarioCount, 1);
  assert.equal(result.scenarios[0].netPnlAccount, "-17000");
  assert.equal(result.scenarios[0].grossLossAccount, "17000");
  assert.equal(result.scenarios[0].riskLimitBreached, true);
  assert.equal(result.scenarios[1].netPnlAccount, "6550");
  assert.equal(result.scenarios[1].stressLossAccount, "0");
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.scenarios));
  assert.ok(Object.isFrozen(result.scenarios[0].currencies));
});

test("FX exposure stress nets gains and losses while preserving gross attribution", () => {
  const result = analyzeFxExposureStress({
    accountCurrency: "USD", startingEquityAccount: "100000", exposures,
    scenarios: [{ id: "offset", shocks: [
      { currency: "EUR", shockPercent: "-10" },
      { currency: "JPY", shockPercent: "-10" },
      { currency: "GBP", shockPercent: "20" }
    ] }]
  });
  assert.equal(result.scenarios[0].netPnlAccount, "-1000");
  assert.equal(result.scenarios[0].grossLossAccount, "10000");
  assert.equal(result.scenarios[0].grossGainAccount, "9000");
  assert.equal(result.scenarios[0].stressLossAccount, "1000");
});

test("FX exposure stress flags equity impairment when a severe shock exceeds equity", () => {
  const result = analyzeFxExposureStress({
    accountCurrency: "USD", startingEquityAccount: "10000",
    exposures: [{ currency: "EUR", exposureAccount: "20000" }],
    scenarios: [{ id: "extreme", shocks: [{ currency: "EUR", shockPercent: "-75" }] }]
  });
  assert.equal(result.scenarios[0].stressedEquityAccount, "-5000");
  assert.equal(result.scenarios[0].equityImpaired, true);
});

test("FX exposure stress rejects duplicate currencies, incomplete shocks and invalid ranges", () => {
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "1", exposures: [
    { currency: "EUR", exposureAccount: "10" }, { currency: "EUR", exposureAccount: "20" }
  ], scenarios: [{ id: "s", shocks: [{ currency: "EUR", shockPercent: "1" }, { currency: "EUR", shockPercent: "2" }] }] }), { code: "DUPLICATE_FX_STRESS_CURRENCY" });
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "1", exposures: [{ currency: "EUR", exposureAccount: "10" }], scenarios: [{ id: "s", shocks: [] }] }), { code: "INVALID_FX_STRESS_SHOCKS" });
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "1", exposures: [{ currency: "EUR", exposureAccount: "10" }], scenarios: [{ id: "s", shocks: [{ currency: "EUR", shockPercent: "-100" }] }] }), { code: "INVALID_FX_STRESS_SHOCK_VALUE" });
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "1", exposures: [{ currency: "USD", exposureAccount: "10" }], scenarios: [{ id: "s", shocks: [{ currency: "USD", shockPercent: "1" }] }] }), { code: "ACCOUNT_CURRENCY_EXPOSURE" });
});

test("FX exposure stress rejects malformed inputs, duplicate scenario ids and unknown fields", () => {
  assert.throws(() => analyzeFxExposureStress(null), { code: "INVALID_FX_STRESS_INPUT" });
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "1", exposures: [{ currency: "EUR", exposureAccount: "10" }], scenarios: [
    { id: "s", shocks: [{ currency: "EUR", shockPercent: "1" }] },
    { id: "s", shocks: [{ currency: "EUR", shockPercent: "2" }] }
  ] }), { code: "INVALID_FX_STRESS_SCENARIO_ID" });
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "1", exposures: [{ currency: "EUR", exposureAccount: "10" }], scenarios: [{ id: "s", shocks: [{ currency: "EUR", shockPercent: "1" }] }], broker: "unknown" }), { code: "UNEXPECTED_FX_STRESS_FIELD" });
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "1", exposures: [{ currency: "EUR", exposureAccount: "0" }], scenarios: [{ id: "s", shocks: [{ currency: "EUR", shockPercent: "1" }] }] }), { code: "INVALID_FX_STRESS_EXPOSURE" });
});

test("FX exposure stress validates loss limits, shock precision and sparse arrays", () => {
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "100", maxLossPercent: "101", exposures: [{ currency: "EUR", exposureAccount: "10" }], scenarios: [{ id: "s", shocks: [{ currency: "EUR", shockPercent: "1" }] }] }), { code: "INVALID_FX_STRESS_LIMIT" });
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "100", exposures: [{ currency: "EUR", exposureAccount: "10" }], scenarios: [{ id: "s", shocks: [{ currency: "EUR", shockPercent: "1.1234567" }] }] }), { code: "INVALID_FX_STRESS_SHOCK_VALUE" });
  const sparse = new Array(1);
  assert.throws(() => analyzeFxExposureStress({ accountCurrency: "USD", startingEquityAccount: "100", exposures: [{ currency: "EUR", exposureAccount: "10" }], scenarios: sparse }), { code: "INVALID_FX_STRESS_SCENARIOS" });
});

test("FX exposure stress rejects unknown and duplicate shock currencies", () => {
  const base = { accountCurrency: "USD", startingEquityAccount: "100", exposures: [{ currency: "EUR", exposureAccount: "10" }] };
  assert.throws(() => analyzeFxExposureStress({ ...base, scenarios: [{ id: "s", shocks: [{ currency: "GBP", shockPercent: "1" }] }] }), { code: "UNKNOWN_FX_STRESS_CURRENCY" });
  assert.throws(() => analyzeFxExposureStress({ ...base, scenarios: [{ id: "s", shocks: [{ currency: "EUR", shockPercent: "1" }, { currency: "EUR", shockPercent: "2" }] }] }), { code: "DUPLICATE_FX_STRESS_SHOCK" });
});

test("Math Foundation version advances for FX exposure stress", () => {
  assert.equal(MATH_FOUNDATION_VERSION, "1.17.0");
});

test("FX exposure stress selects the true worst scenario before output rounding", () => {
  const result = analyzeFxExposureStress({
    accountCurrency: "USD", startingEquityAccount: "100000", precision: 2,
    exposures: [{ currency: "EUR", exposureAccount: "100000.2" }],
    scenarios: [
      { id: "less-severe", shocks: [{ currency: "EUR", shockPercent: "-1" }] },
      { id: "more-severe", shocks: [{ currency: "EUR", shockPercent: "-1.000001" }] }
    ]
  });
  assert.equal(result.scenarios[0].netPnlAccount, "-1000");
  assert.equal(result.scenarios[1].netPnlAccount, "-1000");
  assert.equal(result.worstScenarioId, "more-severe");
});

test("FX exposure stress is deterministic and does not mutate caller input", () => {
  const input = {
    accountCurrency: "USD", startingEquityAccount: "50000",
    exposures: [{ currency: "EUR", exposureAccount: "20000" }],
    scenarios: [{ id: "shock", shocks: [{ currency: "EUR", shockPercent: "-7.5" }] }]
  };
  const before = JSON.stringify(input);
  const first = analyzeFxExposureStress(input);
  const second = analyzeFxExposureStress(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(input), before);
});

test("FX exposure stress compares risk limits without output-rounding false negatives", () => {
  const result = analyzeFxExposureStress({
    accountCurrency: "USD", startingEquityAccount: "1000", maxLossPercent: "5", precision: 2,
    exposures: [{ currency: "EUR", exposureAccount: "1000.0001" }],
    scenarios: [{ id: "just-over-limit", shocks: [{ currency: "EUR", shockPercent: "-5" }] }]
  });
  assert.equal(result.scenarios[0].lossPercentOfStartingEquity, "5");
  assert.equal(result.scenarios[0].riskLimitBreached, true);
});
