# A1 Intent & Task Understanding Foundation — Phase 1

## Scope

This first slice defines a provider-neutral, versioned contract for a proposed interpretation of a user's request. It is deliberately separate from chat routing, task planning, tool execution, memory writes, and business operations.

## Intent envelope

`validateIntentAnalysis` accepts only version `1` with these fields:

- `status`: `understood`, `needs_clarification`, or `unsupported`.
- `intent`: `information`, `calculation`, `business_analysis`, `recordkeeping`, `research`, `planning`, `communication`, `transaction`, `navigation`, or `unknown`.
- `confidence`: finite number from 0 through 1. This is a model/evaluator signal, not proof of correctness.
- `summary`: bounded plain-language summary.
- `entities`: up to 20 `{ type, value }` references extracted from the request.
- `missingInformation`: up to 20 unique fields needed to proceed.
- `clarificationQuestion`: required only when `status` is `needs_clarification`.
- `riskLevel`: `none`, `low`, `elevated`, `high`, or `critical`; descriptive only.

## Safety invariants

- Reject unknown fields, unsupported enum values, malformed objects, accessors, sparse arrays, oversized collections, invalid confidence, and inconsistent status combinations.
- Normalize text into fresh output objects; never return references to caller-owned arrays or entity objects.
- The contract describes intent only. It does not authorize, plan, invoke, or execute tools or transactions.
- `riskLevel` and `confidence` are untrusted interpretation metadata. Neither grants permission or bypasses a future policy/approval gate.
- A `needs_clarification` result must identify at least one missing input and ask one bounded question.
- `unsupported` must use `unknown`; `understood` must use a recognized intent.

## Explicit non-goals

This phase does not implement multilingual intent classification, semantic understanding, task decomposition, capability discovery, permission decisions, workflow orchestration, persistent context, or integration into `/api/chat` or `/api/tasks/plan`. Those require separate contracts and evaluations. Existing chat and planner behavior remains unchanged.

## Verification

`tests/intent-contract.test.mjs` covers valid envelopes, clarification consistency, unsupported intents, enum/confidence validation, unknown keys, collection bounds, text normalization, accessor rejection without getter execution, sparse arrays, and output isolation.
