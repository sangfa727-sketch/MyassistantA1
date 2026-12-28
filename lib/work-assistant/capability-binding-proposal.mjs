import { validateIntentAnalysis } from "./intent-contract.mjs";
import { validateTaskPlan } from "./task-plan-contract.mjs";
import { validateCapabilityCatalog } from "./capability-catalog-contract.mjs";

/**
 * Build a non-executing, intent-level capability candidate proposal.
 * A matching intent is only a coarse filter: it never binds a task, grants authority,
 * or proves that a capability is semantically suitable for the task.
 */
export function proposeCapabilityBindings(intentInput, planInput, catalogInput) {
  const intent = validateIntentAnalysis(intentInput);
  const plan = validateTaskPlan(planInput);
  const catalog = validateCapabilityCatalog(catalogInput);

  if (intent.status !== "understood") {
    return {
      version: 1,
      status: "blocked",
      reason: "intent_not_understood",
      taskBindings: [],
      selectedCapabilityIds: [],
      executionAuthorized: false
    };
  }

  if (plan.status === "needs_clarification") {
    return {
      version: 1,
      status: "needs_clarification",
      reason: "task_plan_incomplete",
      taskBindings: [],
      selectedCapabilityIds: [],
      executionAuthorized: false
    };
  }

  const taskBindings = plan.tasks.map((task) => {
    const matches = catalog.capabilities
      .filter((capability) => capability.intents.includes(intent.intent))
      .map((capability) => ({
        capabilityId: capability.id,
        name: capability.name,
        effect: capability.effect,
        approval: capability.approval,
        enabled: capability.enabled
      }))
      .sort((a, b) => a.capabilityId < b.capabilityId ? -1 : a.capabilityId > b.capabilityId ? 1 : 0);
    const enabledCount = matches.filter((candidate) => candidate.enabled).length;
    const status = enabledCount > 1
      ? "ambiguous_candidates"
      : enabledCount === 1
        ? "candidate_review_required"
        : matches.length
          ? "disabled_only"
          : "no_candidate";
    return { taskId: task.id, status, candidates: matches };
  });

  const status = taskBindings.every((binding) => binding.status === "no_candidate" || binding.status === "disabled_only")
    ? "unmatched"
    : "review_required";

  return {
    version: 1,
    status,
    matchingBasis: "intent_label_only",
    taskBindings,
    selectedCapabilityIds: [],
    executionAuthorized: false
  };
}
