// Coding foundation — A1's developer knowledge base.
//
// Scope (agreed 2026-12-29): the complete coding knowledge A1 needs to
// understand and build software — languages, frontend/UI-UX, backend,
// networking, security and software engineering — organized by domain.
//
// Deliberately NOT here yet (to be designed later):
// - process: how A1 plans and executes coding work autonomously
// - rules: standing constraints on how A1 may code
// - evaluation: suites that grade A1's coding ability
//
// This module is knowledge only. When an LLM is connected, an adapter
// feeds the relevant domain/topic knowledge to the model; the model does
// not magically know this file exists.

import { LANGUAGES_DOMAIN } from "./languages.mjs";
import { FRONTEND_DOMAIN } from "./frontend.mjs";
import { BACKEND_DOMAIN } from "./backend.mjs";
import { NETWORKING_DOMAIN, SECURITY_DOMAIN } from "./networking-security.mjs";
import { ENGINEERING_DOMAIN } from "./engineering.mjs";
import { SYSTEMS_DOMAIN, DATA_DOMAIN } from "./systems.mjs";

export const CODING_FOUNDATION_VERSION = 1;

export const CODING_DOMAINS = Object.freeze([
  LANGUAGES_DOMAIN,
  FRONTEND_DOMAIN,
  BACKEND_DOMAIN,
  NETWORKING_DOMAIN,
  SECURITY_DOMAIN,
  ENGINEERING_DOMAIN,
  SYSTEMS_DOMAIN,
  DATA_DOMAIN,
]);

export function listCodingDomains() {
  return CODING_DOMAINS.map((domain) => ({
    id: domain.id,
    title: domain.title,
    summary: domain.summary,
    topicCount: domain.topics.length,
  }));
}

export function getCodingDomain(domainId) {
  return CODING_DOMAINS.find((domain) => domain.id === domainId) ?? null;
}

export function getCodingTopic(topicId) {
  for (const domain of CODING_DOMAINS) {
    const topic = domain.topics.find((entry) => entry.id === topicId);
    if (topic) return { domainId: domain.id, ...topic };
  }
  return null;
}

// Keyword lookup over titles, summaries, concepts and pitfalls so a future
// adapter can pull the relevant knowledge for a task without loading all.
export function searchCodingKnowledge(query, limit = 8) {
  const terms = String(query ?? "")
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .filter((term) => term.length > 1);
  if (terms.length === 0) return [];

  const scored = [];
  for (const domain of CODING_DOMAINS) {
    for (const topic of domain.topics) {
      const haystack = [
        domain.title,
        topic.title,
        topic.summary,
        ...topic.concepts,
        ...topic.pitfalls,
      ]
        .join(" ")
        .toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (topic.title.toLowerCase().includes(term)) score += 3;
        else if (haystack.includes(term)) score += 1;
      }
      if (score > 0) {
        scored.push({
          domainId: domain.id,
          topicId: topic.id,
          title: topic.title,
          summary: topic.summary,
          score,
        });
      }
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || a.topicId.localeCompare(b.topicId))
    .slice(0, Math.max(0, limit));
}

// Structural integrity of the knowledge base itself: unique ids and every
// topic carrying concepts and pitfalls. Returns a list of problems.
export function validateCodingFoundation(domains = CODING_DOMAINS) {
  const problems = [];
  const domainIds = new Set();
  const topicIds = new Set();
  for (const domain of domains) {
    if (!domain.id || !domain.title || !domain.summary) {
      problems.push(`domain missing id/title/summary: ${domain.id ?? "?"}`);
    }
    if (domainIds.has(domain.id)) problems.push(`duplicate domain id: ${domain.id}`);
    domainIds.add(domain.id);
    if (!Array.isArray(domain.topics) || domain.topics.length === 0) {
      problems.push(`domain has no topics: ${domain.id}`);
      continue;
    }
    for (const topic of domain.topics) {
      if (!topic.id || !topic.title || !topic.summary) {
        problems.push(`topic missing id/title/summary in ${domain.id}`);
      }
      if (topicIds.has(topic.id)) problems.push(`duplicate topic id: ${topic.id}`);
      topicIds.add(topic.id);
      if (!Array.isArray(topic.concepts) || topic.concepts.length < 3) {
        problems.push(`topic needs at least 3 concepts: ${topic.id}`);
      }
      if (!Array.isArray(topic.pitfalls) || topic.pitfalls.length < 1) {
        problems.push(`topic needs at least 1 pitfall: ${topic.id}`);
      }
    }
  }
  return problems;
}

export {
  CODING_PROCESS_VERSION,
  CODING_PHASES,
  SLICE_STATES,
  SLICE_AUDIT_DIMENSIONS,
  ESCALATION_CONDITIONS,
  getCodingPhase,
  canTransitionPhase,
  canTransitionSlice,
  validateSlice,
  sliceAuditGaps,
  nextCodingStep,
  DELEGATION_HARD_EXCLUSIONS,
  validateDelegationGrant,
  isWithinDelegation,
  canAutoMerge,
  delegationStatus,
  FAILURE_RECOVERY_POLICY,
  classifyFailure,
} from "./process.mjs";

export {
  CODING_RULES_VERSION,
  CODING_RULES,
  listCodingRules,
  getCodingRule,
  checkActionAgainstRules,
  validateCodingRules,
} from "./rules.mjs";
export {
  CODING_EVALUATION_VERSION,
  CODING_EVAL_CASES,
  CODING_EVAL_CATEGORIES,
  scoreEvalCase,
  scoreEvalRun,
  validateEvalCases,
} from "./evaluation.mjs";
