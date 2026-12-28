import { Decimal, MathFoundationError } from "./decimal.mjs";
export { ROUNDING_MODES, roundDecimal, formatFixed } from "./rounding.mjs";
export { calculateBusinessFormula, listBusinessFormulas } from "./business.mjs";
export { ACCOUNT_TYPES, createJournalEntry, buildGeneralLedger, buildTrialBalance } from "./accounting.mjs";
export { replayJournalLifecycle } from "./journal-lifecycle.mjs";
export { authorizeAccountingJournalAction } from "./accounting-authorization.mjs";
export { buildIncomeStatement, buildCashFlowStatement } from "./statements.mjs";
export { calculateFinancialRatios } from "./financial-ratios.mjs";
export { forecastFinancialScenarios, calculateBreakEven, analyzeForecastSensitivity } from "./forecasting.mjs";
export { calculatePosSale, reconcilePosTenders } from "./pos.mjs";
export { calculatePosInventoryAccounting } from "./pos-inventory-accounting.mjs";
export { calculateInventoryPosition, calculateReorderPoint, calculateSafetyStock, calculateInventoryTurnover, calculateInventoryValuation, calculateInventoryMovement } from "./inventory.mjs";
export { calculateInventoryCosting } from "./inventory-costing.mjs";
export { calculateInventoryReconciliation } from "./inventory-reconciliation.mjs";
export { calculateInventoryEventCost } from "./inventory-event-cost.mjs";
export { analyzeCandles, calculateSMA, calculateRSI } from "./market.mjs";
export { calculateATR } from "./atr.mjs";
export { calculateADX } from "./adx.mjs";
export { calculateBollingerBands } from "./bollinger.mjs";
export { calculateMACD } from "./macd.mjs";
export { calculateStochastic } from "./stochastic.mjs";
export { calculateIchimoku } from "./ichimoku.mjs";
export { calculateDonchianChannel } from "./donchian.mjs";
export { calculateSupertrend } from "./supertrend.mjs";
export { calculateMarketStructure } from "./market-structure.mjs";
export { calculateLiquiditySweeps } from "./liquidity-sweeps.mjs";
export { calculateFairValueGaps } from "./fair-value-gaps.mjs";
export { calculateOrderBlocks } from "./order-blocks.mjs";
export { analyzeFxConfluence } from "./fx-confluence.mjs";
export { backtestFxConfluence } from "./fx-confluence-backtest.mjs";
export { validateFxConfluenceWalkForward } from "./fx-confluence-validation.mjs";
export { evaluateFxConfluenceRobustness } from "./fx-confluence-robustness.mjs";
export { classifyFxMarketRegime } from "./fx-market-regime.mjs";
export { evaluateFxRegimeConditionalOos } from "./fx-regime-conditional-oos.mjs";
export { evaluateFxForwardValidation } from "./fx-forward-validation.mjs";
export { replayFxPaperJournal } from "./fx-paper-journal.mjs";
export { evaluateFxPaperRiskGate } from "./fx-paper-risk-gate.mjs";
export { calculatePivotPoints, PIVOT_POINT_METHODS } from "./pivot-points.mjs";
export { calculatePositionSize, calculateTradeRiskReward, calculateTradeExpectancy } from "./trading-risk.mjs";
export { convertCurrencyAmount, calculateFxPipValue, calculateFxMarginRequirement, calculateFxTradingCost } from "./fx.mjs";
export { analyzeFxExecutionQuality } from "./fx-execution.mjs";
export { analyzeFxExposureStress } from "./fx-exposure-stress.mjs";
export { analyzeFxMarginStress } from "./fx-margin-stress.mjs";
export { calculateFxSwapRollover } from "./fx-swap.mjs";
export { calculateFxTradeCostLedger } from "./fx-trade-cost-ledger.mjs";
export { evaluateFxRiskAdmission } from "./fx-risk-admission.mjs";
export { evaluateFxRiskReservationTransition } from "./fx-risk-reservation-transition.mjs";
export { canonicalizeFxReservationRequest, evaluateFxReservationIdempotency } from "./fx-risk-reservation-idempotency.mjs";
export { calculateFxRiskReservationCapacity } from "./fx-risk-reservation-capacity.mjs";
export { evaluateFxRiskReservationAdmission } from "./fx-risk-reservation-admission.mjs";
export { runFxRiskReservationUnitOfWork } from "./fx-risk-reservation-runtime.mjs";
export { runFxRiskReservationAdmissionCommand } from "./fx-risk-reservation-orchestration.mjs";
export { runFxRiskReservationConsumeCommand } from "./fx-risk-reservation-consume-orchestration.mjs";
export { runFxRiskReservationReleaseCommand } from "./fx-risk-reservation-release-orchestration.mjs";
export { runFxRiskReservationExpiryWorker } from "./fx-risk-reservation-expiry-worker.mjs";
export { calculateCurrencyStrength } from "./currency-strength.mjs";
export { calculateCurrencyCorrelation } from "./currency-correlation.mjs";
export { calculatePortfolioRisk } from "./portfolio-risk.mjs";
export { simulateTradingStrategyRisk } from "./strategy-simulation.mjs";
export { analyzeTradingPerformance } from "./trading-performance.mjs";
export { evaluateWalkForwardStrategy } from "./walk-forward.mjs";

export const MATH_FOUNDATION_VERSION = "1.57.0";
export const MATH_FOUNDATION_ENGINE = "decimal-bigint-v1";

const OPERATIONS = new Set(["add", "subtract", "multiply", "divide", "modulo"]);

export function calculateDecimal({ operation, operands, precision = 12 } = {}) {
  if (!OPERATIONS.has(operation)) {
    throw new MathFoundationError("UNSUPPORTED_OPERATION", "Supported operations are add, subtract, multiply, divide and modulo.");
  }
  if (!Array.isArray(operands) || operands.length !== 2) {
    throw new MathFoundationError("INVALID_OPERANDS", "Exactly two operands are required.");
  }

  const left = Decimal.from(operands[0]);
  const right = Decimal.from(operands[1]);
  let value;
  let exact = true;

  if (operation === "add") value = left.add(right);
  else if (operation === "subtract") value = left.subtract(right);
  else if (operation === "multiply") value = left.multiply(right);
  else if (operation === "modulo") value = left.modulo(right);
  else {
    const divided = left.divide(right, precision);
    value = divided.value;
    exact = divided.exact;
  }

  return Object.freeze({
    ok: true,
    engine: MATH_FOUNDATION_ENGINE,
    version: MATH_FOUNDATION_VERSION,
    operation,
    operands: Object.freeze([left.toString(), right.toString()]),
    result: value.toString(),
    exact,
    precision: operation === "divide" ? precision : null,
    trace: Object.freeze(["parse-decimal", "compute-with-bigint", "normalize-result"])
  });
}
export { calculatePayroll, calculatePayrollBatch } from "./payroll.mjs";
export { calculateDepreciation, calculateLoanAmortization, calculateAging, calculateBudgetVariance, calculateProgressiveTax } from "./finance-extras.mjs";
export { calculatePosCreditSettlement, calculatePosReturn, checkIdempotency } from "./pos-settlement.mjs";
export { SCIENCE_CONSTANTS, SENSOR_CATALOG, sensorsForPlatform, ultrasonicDistance, distanceFromImageSize, cameraGeometry, calculateMotion, stoppingDistance, interpretLight, calculateSound, interpretGas, calculatePressure, calculateDewPoint, interpretSoil, movingAverage, kalmanStep, obstacleAvoidance, weighedPrice } from "./science-sensors.mjs";
export { assessImageQuality, recordEnhancement } from "./image-quality.mjs";
export { trajectoryFeatures, visionPresentationDecision } from "./vision-inference.mjs";
export { signalFeatures, frequencySpectrum, detectImpacts, estimatePeriod } from "./signal-processing.mjs";
export { solarPosition, moonPhase, terrainSlope, slopeRisk, mineralCandidates, oreGrade, MINERAL_REFERENCE } from "./earth-sky.mjs";
export { compassPoint, directionFromSun, shadowStickDirection, polarisLatitude, southernCrossDirection, bearingAndDistance, deadReckoning } from "./celestial-navigation.mjs";
export { STOP_PROTOCOL, hazardRouteDecision, survivalPriorities, SURVIVAL_CONTEXTS, contextSafetyGuidance } from "./survival-guidance.mjs";
export { HAZARD_SENSOR_TYPES, fuseHazardReadings, lowestRiskPath } from "./hazard-risk-map.mjs";
