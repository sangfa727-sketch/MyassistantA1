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
- A `needs_clarification` result must identify at least one missing input and ask one bounded question; `intent` may be `unknown` when the request itself is ambiguous.
- `unsupported` must use `unknown`; `understood` must use a recognized intent.

## Explicit non-goals

The provider-neutral adapter builds a bounded prompt, passes the request as JSON-encoded untrusted data to a caller-supplied generator, parses JSON-only output, and validates it through `validateIntentAnalysis`. It does not select or configure a model provider, call a network, or integrate into `/api/chat` or `/api/tasks/plan`.

This phase does not implement a production model provider, multilingual quality guarantees, semantic understanding guarantees, task decomposition, capability discovery, permission decisions, workflow orchestration, or persistent context. Existing chat and planner behavior remains unchanged.

## Intent adapter contract evaluation

- `tests/intent-understanding-evaluation.test.mjs` adds eight deterministic fixtures spanning Burmese and English inputs, calculation, business analysis, recordkeeping, research, ambiguity/clarification, unsupported capability, and instruction-like user content.
- Each fixture verifies JSON request delimiting, one generator invocation, strict output validation, and expected `status` / `intent` / missing-information envelope.
- These fixtures use a deterministic fake generator. They validate adapter and contract behavior only; they do **not** measure live-model semantic accuracy, translation quality, prompt-injection resistance, or confidence calibration.
- Confidence is intentionally not used as an accuracy oracle. A future model-backed evaluation must record model/provider/version, use independently reviewed expected labels, include human adjudication for ambiguous cases, and report per-language/per-risk failures rather than only aggregate pass rate.
- No live model, network, tools, business action, or user data is invoked by this suite.

## Verification

`tests/intent-contract.test.mjs` covers valid envelopes, including clarification when the intent is unknown, unsupported intents, enum/confidence validation, unknown keys, collection bounds, text normalization, accessor rejection without getter execution, sparse arrays, and output isolation. `tests/intent-adapter.test.mjs` covers bounded prompt construction, JSON data delimiting, one-call generator behavior, malformed output rejection, schema enforcement, and provider-error propagation.
