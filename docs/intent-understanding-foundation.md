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


# Task Planning & Decomposition Foundation — Phase 2 (first slice)

## Task plan contract

`validateTaskPlan` defines a version-1, provider-neutral plan envelope:

- `status`: `ready` or `needs_clarification`.
- `summary`: bounded description of the proposed work.
- `tasks`: up to 50 tasks with stable IDs, title, description, dependencies, preconditions, inputs, and expected outputs.
- `missingInformation` and `clarificationQuestion`: required only when the plan cannot yet be completed reliably.

## Validation and safety invariants

- Reject unknown fields, unsupported versions/statuses, malformed objects, accessors, sparse arrays, duplicate task IDs/list values, oversized collections, and invalid text.
- Every dependency must reference a task in the same plan; self-dependencies and dependency cycles are rejected.
- Return fresh normalized objects so caller-owned data cannot be mutated through the result.
- A ready plan must contain at least one task and no clarification fields. A clarification plan must include missing information and one question.
- A plan is descriptive data only. It does not authorize tool use, grant permissions, execute tasks, mutate business records, or imply that preconditions have been verified.
- Preconditions and expected outputs are declarative strings at this stage; no runtime scheduler or dependency executor is included.

## Scope boundary

This is the first contract slice of Task Planning & Decomposition. It does not yet generate plans from natural language, inspect available tools/capabilities, estimate costs, schedule work, execute tasks, or connect to production workflows. Existing chat, intent adapter, and planner routes remain unchanged.

## Verification

`tests/task-plan-contract.test.mjs` covers valid plans, clarification plans, output isolation, unknown fields, version checks, duplicate IDs, missing dependencies, self-dependencies, cycles, accessors, sparse arrays, list duplication, inconsistent clarification state, and collection limits.


## Task planning contract evaluation

- `tests/task-planning-evaluation.test.mjs` adds deterministic fixtures for linear dependencies, independent parallel tasks, Burmese clarification, unknown dependencies, cycles, empty ready plans, execution-authority injection, and the 50-task boundary.
- Additional checks verify output isolation, accessor rejection without executing getters, and that declarative preconditions are not represented as verified facts.
- The suite validates the contract boundary with known inputs and expected accept/reject outcomes. It does not measure live-model decomposition quality, optimal task ordering, runtime scheduling, or execution success.
- No model provider, network, tool, business action, or production user data is invoked.


## Provider-neutral task-plan generation adapter

- `lib/work-assistant/task-plan-adapter.mjs` accepts a validated, understood intent plus optional bounded text context and builds a provider-neutral JSON-delimited prompt.
- The caller-supplied generator is invoked exactly once. Its output must be bounded JSON text and is validated by `validateTaskPlan`; malformed, wrapped, oversized, or authority-bearing output is rejected.
- Clarification or unsupported intent is rejected before invoking the generator. The upstream intent stage must resolve the user's missing information first; the adapter does not invent tasks.
- Prompt data is explicitly untrusted. The adapter does not select a provider, perform network requests, inspect tools/capabilities, schedule or execute tasks, grant permissions, or modify business records.
- `tests/task-plan-adapter.test.mjs` covers prompt delimiting, bounds, exactly-once generation, strict schema validation, clarification/unsupported gating, malformed output, and provider failure propagation.
- These tests validate adapter behavior with deterministic fake generators; they do not establish live-model planning quality or prompt-injection immunity.


## Task-plan generation evaluation

- `tests/task-plan-generation-evaluation.test.mjs` adds independently declared known-answer plans for English supplier comparison, Burmese inventory planning, Shan-script trade vocabulary, Simplified Chinese inventory/reorder planning, Thai sales/cost analysis, and clarification when a required period is missing.
- Tests verify exact generated plan structure, dependency chains, parallel prerequisites, and that clarification produces no guessed tasks.
- Adversarial output cases reject unknown dependencies, dependency cycles, extra execution-authority fields, and task-bearing clarification responses.
- Clarification/unsupported intent is rejected before the generator callback is invoked.
- All cases use deterministic fake generators. This measures adapter-to-contract behavior against fixed fixtures; it does **not** establish live-model planning quality, optimal decomposition, semantic accuracy, or full prompt-injection resistance.
- No production provider, network, tool execution, scheduler, permission grant, business action, or user data is involved.

- Adds a Shan-script trade/business fixture using the dictionary-attested terms `ၵႃႉၶၢႆ` (trade/sell/exchange goods) and `ၵူၼ်းၶၢႆၶူဝ်း` (seller of goods). The fixture exercises Unicode preservation and the task-plan contract; surrounding descriptions remain Burmese because full Shan sentence quality has not been independently validated.
- Shan coverage is an initial vocabulary/script smoke test, not a claim of fluent Shan understanding. Regional variety, grammar, natural phrasing, and additional business vocabulary require review by native Shan speakers before production-quality language support is claimed.
- Adds a Simplified Chinese inventory/replenishment fixture and a Thai sales/cost-analysis fixture. These deterministic fixtures check that CJK and Thai Unicode text survives the adapter and strict task-plan contract with independently declared expected outputs.
- Chinese and Thai coverage here is fixture-level contract/Unicode coverage, not live translation or semantic-understanding validation. Naturalness, regional vocabulary, and task correctness require independent native-speaker review before production-quality language support is claimed.


# Capability Catalog & Risk Metadata Foundation — Phase 3 (first slice)

## Declarative capability catalog

`validateCapabilityCatalog` accepts a version-1 catalog of up to 100 capability descriptors. Each descriptor contains a stable ID, name, description, supported intent labels, effect class, approval level, and enabled flag.

Effect classes are `read_only`, `draft_write`, `external_action`, `financial_action`, and `destructive`. Approval levels are `none`, `user_confirmation`, and `elevated_confirmation`.

## Safety invariants

- Read-only capabilities must use approval `none`; every non-read-only capability must declare an approval level.
- Financial and destructive capabilities require `elevated_confirmation` metadata.
- Unknown fields, invalid intent/effect/approval values, duplicate IDs or intent labels, accessors, sparse arrays, malformed objects, and oversized catalogs are rejected.
- Validation returns isolated normalized data.
- The `enabled` flag is descriptive catalog metadata only. It is not authorization, proof of availability, or permission to execute.
- Capability descriptors do not replace user/session authorization, tenant/data-scope checks, policy evaluation, or explicit approval at action time.

## Scope boundary

This slice defines and validates catalog metadata only. It does not register live tools, discover providers, bind task plans to capabilities, evaluate runtime permissions, request approvals, invoke tools, schedule workflows, or execute actions. No production provider, network, business record, or user data is involved.

## Verification

`tests/capability-catalog-contract.test.mjs` covers valid catalog normalization and isolation, effect-to-approval invariants, invalid/duplicate intents and IDs, unknown fields, accessor/sparse-array rejection, size limits, and the non-authoritative nature of the enabled flag.


# Capability Selection & Binding Proposal — Phase 3 (second slice)

## Non-executing candidate proposal

`proposeCapabilityBindings(intent, taskPlan, catalog)` validates all three inputs through their existing strict contracts, then creates an intent-level candidate list for each task. Candidate matching is deliberately coarse: it checks only whether a capability declares the already-understood intent label.

- Candidate metadata includes capability ID, name, effect class, approval level, and enabled state.
- Candidate IDs are sorted deterministically. Multiple enabled matches are reported as `ambiguous_candidates`; one enabled match is `candidate_review_required`; disabled-only matches and no matches are surfaced distinctly.
- Even a single enabled candidate is only a review candidate. The proposal never chooses a capability, and `selectedCapabilityIds` is always empty.
- Clarification/unsupported intent and clarification task plans produce no task bindings.
- The output explicitly reports `executionAuthorized: false`. Catalog `enabled`, effect, and approval fields remain descriptive metadata, not runtime permission.

## Explicit limitations and safety boundary

This is not semantic task-to-tool matching. A shared intent label does not prove that a capability can perform the task, has the correct inputs, is available in the current session, or is authorized for the current user/tenant/data scope. Before any future execution, A1 still needs task-specific capability schemas, runtime availability checks, authenticated authorization and tenant isolation, policy evaluation, action-time approval, and a separately gated executor. No tool is invoked and no business data is read or changed by this proposal.

## Verification

`tests/capability-binding-proposal.test.mjs` covers multiple and single candidates, disabled-only and unmatched results, clarification/unsupported gating, strict upstream contract validation, deterministic ordering, output isolation, and the invariant that no candidate is selected or execution authorized.


# Permission & Approval Foundation — Phase 4 (first slice)

## Permission request and approval evidence contracts

- `validatePermissionRequest` defines a bounded request envelope binding an actor and tenant to one task, capability, effect class, resource identity, and SHA-256 digest of the exact action payload. The request has a bounded UTC validity window.
- `validateApprovalRecord` validates a decision record carrying the same action-binding fields, a decision, an approver identity, and its own validity window.
- `evaluateApprovalBinding` checks exact request/approval correspondence, request and approval expiry, denial, and independent approver separation for elevated confirmation. It returns evidence-matching status only.
- Approval decision timestamps must not predate the permission request; this chronology check is covered by a regression case.
- Read-only requests use `approvalLevel: none`; write/external actions require an approval level; financial and destructive actions require elevated confirmation.
- An approval cannot be replayed for a different actor, tenant, task, capability, resource, effect, or payload digest. Changing even one action parameter must produce a new digest and approval.

## Security boundary and non-goals

- These contracts validate data shape and compare claims. They do **not** authenticate actor or approver identities, prove that an approval record was issued by a trusted service, evaluate tenant membership/RBAC/ABAC, establish resource ownership, enforce policy, or authorize execution.
- A production gate must obtain actor identity from a trusted server-side session, load policy and tenant scope from trusted storage, compute the payload digest server-side, authenticate the approver, persist an immutable approval event, re-check policy and expiry immediately before execution, and prevent replay/idempotently bind the action.
- Model output, client-submitted actor IDs, catalog `enabled`, capability candidates, and approval JSON are untrusted input. None may be treated as a permission grant.
- No tool invocation, business action, database mutation, production identity lookup, or approval persistence is included in this first slice.

## Verification

`tests/permission-approval-contract.test.mjs` covers action binding, tenant/actor/task/capability/resource/payload mismatch, effect-to-approval requirements, elevated approver separation, denial, expiry, malformed digests, unknown fields, accessor rejection without getter execution, and output isolation.


# Context & State Management Foundation — Phase 5 (first slice)

## Work-context snapshot contract

- `validateWorkContext` defines a version-1, bounded snapshot linking one actor, tenant, session, conversation, and task set.
- Each snapshot carries a positive revision marker, lifecycle status, UTC creation/update/expiry timestamps, a bounded summary, and task progress lists.
- Task IDs must be unique and bounded. Completed and pending IDs must partition the declared task set; an active task must be pending.
- Lifecycle invariants distinguish active, paused, completed, and expired snapshots. Completed snapshots must have no pending tasks and must mark every task complete.
- Validation returns fresh normalized data and rejects unknown keys, accessors, sparse arrays, invalid timestamps, malformed IDs, inconsistent task state, and oversized collections.

## Trust boundary and explicit non-goals

- Actor, tenant, session, and conversation identifiers are untrusted scope claims. A future server integration must derive actor/tenant identity from authenticated server-side state and enforce ownership before reading or writing snapshots.
- The contract does not persist context, authenticate identity, enforce tenant isolation, resolve concurrent revisions, perform state transitions, recover sessions, or execute tasks.
- Revision is a caller-provided version marker only; compare-and-swap persistence and stale-write rejection are future work.
- Summary text is opaque context data, not trusted instructions, policy, approval, or execution authority.
- No database, auth, API route, browser storage, production data, or external side effect is changed by this slice.

## Verification

`tests/work-context-contract.test.mjs` covers normalization/isolation, strict fields and accessor rejection, identity/revision/timestamp bounds, task-set partitioning, lifecycle invariants, expired snapshots, and Burmese/Shan/Chinese/Thai Unicode preservation. These deterministic tests validate the contract only; they do not prove runtime context correctness or tenant isolation.


# Context & State Management Foundation — Phase 5 (second slice)

## Deterministic lifecycle transitions and revision checks

- `transitionWorkContext` applies one bounded command to an already validated snapshot: complete the active task, pause, resume, or expire.
- Completing a task is restricted to the current active task. The next pending task is selected deterministically in the declared task order; completing the last task moves the context to terminal `completed`.
- Pause/resume preserve the pending task set. Expiry is allowed only at or after `expiresAt`; completed and expired contexts are terminal.
- Every accepted transition requires the caller's `expectedRevision` to match the snapshot revision, advances the revision exactly once, and requires a strictly later UTC timestamp.
- A stale revision throws a typed `WorkContextRevisionConflictError` with code `REVISION_CONFLICT`; input snapshots are not mutated.

## Concurrency and trust boundary

- This is a pure deterministic transition contract, **not** a persistence-level concurrency guarantee. A production repository must perform an atomic compare-and-swap update (for example, update where context ID, authenticated actor/tenant scope, and current revision all match) and treat zero updated rows as a conflict. Never implement this as a separate read followed by an unconditional write.
- The caller-provided clock value is not trusted time. Production expiry and timestamps must come from a trusted server clock; identity and tenant scope must come from authenticated server-side state.
- No database, API route, authentication, scheduler, browser storage, task execution, or production data is changed in this slice.

## Verification

- `tests/work-context-transition.test.mjs` covers deterministic task advancement, completion, pause/resume, stale revision rejection, terminal-state protection, expiry boundary, malformed/accessor command rejection, monotonic timestamps, revision overflow, and output isolation.
- These tests validate pure contract behavior only. They do not prove database atomicity, distributed locking, runtime expiry, authorization, or cross-process concurrency safety.
