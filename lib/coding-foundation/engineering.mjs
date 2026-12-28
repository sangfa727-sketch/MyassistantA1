// Coding foundation — software engineering practice knowledge.

export const ENGINEERING_DOMAIN = {
  id: "engineering",
  title: "Software Engineering",
  summary:
    "Architecture, code quality, testing, version control, deployment and debugging: how software is built to last.",
  topics: [
    {
      id: "architecture",
      title: "Architecture and system design",
      summary:
        "Architecture is the set of decisions that are expensive to change: boundaries, data ownership, and how parts communicate.",
      concepts: [
        "monolith vs modular monolith vs microservices; start simple, split on proven need",
        "layering: presentation, application/service, domain, infrastructure; dependency direction inward",
        "domain modeling: entities, value objects, aggregates, invariants enforced in one place",
        "shared core with vertical modules vs separate systems per product (blast radius tradeoffs)",
        "API-first and contract-first design between teams/services",
        "caching, queues and read models (CQRS) only where measured need exists",
        "scalability: stateless app servers, horizontal scaling, sharding, hot partitions",
        "consistency models: strong vs eventual; where each is acceptable",
        "build vs buy; vendor lock-in assessment; exit strategies",
        "architecture decision records (ADR) capturing why, not just what",
      ],
      pitfalls: [
        "microservices for a one-person team: distributed-systems cost without the benefit",
        "shared database tables written by many modules with no owner",
        "premature abstraction: generalizing before the second real use case",
      ],
    },
    {
      id: "code-quality",
      title: "Code quality and refactoring",
      summary:
        "Readable code with clear names and small functions is cheaper to change; refactoring improves structure without changing behavior.",
      concepts: [
        "naming that reveals intent; functions doing one thing; early returns over deep nesting",
        "DRY vs duplication: duplicate twice, abstract on the third with a real pattern",
        "SOLID principles, especially single responsibility and dependency inversion",
        "pure functions and immutable data where practical; side effects at the edges",
        "error handling: fail fast on programmer errors, handle expected failures explicitly",
        "linters/formatters (ESLint, Prettier, ruff) as automated style, not debate",
        "code review: correctness, security, tests, readability; small diffs reviewed better",
        "technical debt: deliberate vs accidental; pay down where change is frequent",
      ],
      pitfalls: [
        "giant files/functions nobody dares to touch",
        "commenting what instead of why; stale comments lying about code",
        "copy-paste fixes applied to one copy and missed in others",
      ],
    },
    {
      id: "testing",
      title: "Testing",
      summary:
        "Tests prove behavior: unit for logic, integration for boundaries, end-to-end for critical user paths.",
      concepts: [
        "test pyramid: many unit, fewer integration, few E2E; each layer catches different bugs",
        "unit tests: pure logic, edge cases, boundary values, error paths",
        "integration tests: real database/API contracts, migrations up/down",
        "E2E/browser tests: login, checkout, core flows on real UI",
        "test doubles: mocks/stubs/fakes; mock at boundaries, not internals",
        "deterministic tests: fixed clocks/seeds, no network, isolated data",
        "regression tests: every fixed bug gets a test that would have caught it",
        "coverage as a signal, not a target; mutation testing for assertion quality",
        "negative/security tests: unauthorized access must fail, invalid input rejected",
        "manual device testing: real phones reveal keyboard, touch and layout bugs headless tests miss",
      ],
      pitfalls: [
        "tests that pass while the feature is broken in the hand (asserting implementation, not behavior)",
        "flaky tests ignored until the suite means nothing",
        "testing only the happy path; money/auth code needs adversarial cases",
      ],
    },
    {
      id: "git-and-collaboration",
      title: "Git and collaboration",
      summary:
        "Version control with branches, pull requests and CI is how changes stay reviewable, reversible and safe.",
      concepts: [
        "commits: small, atomic, message explains why; conventional commit prefixes",
        "branches: feature branches, trunk-based vs gitflow, protected main",
        "pull requests: description, screenshots for UI, test evidence, reviewer approval",
        "merge vs squash vs rebase; resolving conflicts by understanding both sides",
        "CI: build, lint, typecheck, tests on every PR; required checks before merge",
        "code owners, branch protection, no force-push to shared branches",
        "issues and project boards; linking commits/PRs to issues",
        "semantic versioning and changelogs for released software",
      ],
      pitfalls: [
        "huge multi-feature PRs nobody can review properly",
        "committing secrets, build artifacts or generated files that drift",
        "merging red CI because it is probably fine",
      ],
    },
    {
      id: "devops-deployment",
      title: "DevOps and deployment",
      summary:
        "Shipping safely: environments, CI/CD pipelines, containers, infrastructure as code, and rollback.",
      concepts: [
        "environments: local, development, staging, production with separate data/secrets",
        "CI/CD: build once, promote the same artifact; automated deploy with health gates",
        "containers (Docker): images, layers, compose for local stacks; Kubernetes when scale demands",
        "hosting shapes: static hosting, serverless functions, VPS, PaaS (Vercel/Render/Railway), cloud VMs",
        "infrastructure as code (Terraform) and reproducible setup scripts",
        "environment variables and secret injection per environment",
        "database migrations in deploy pipeline: expand-contract, backward compatible",
        "zero-downtime deploys: rolling/blue-green, feature flags, instant rollback",
        "domains, DNS, TLS certificates, CDN configuration",
        "cost awareness: idle resources, egress fees, per-request pricing surprises",
      ],
      pitfalls: [
        "deploying untested migrations straight to production",
        "production secrets copied into development or chat",
        "no rollback plan; fixing forward under pressure",
      ],
    },
    {
      id: "debugging",
      title: "Debugging and problem solving",
      summary:
        "Debugging is hypothesis testing: reproduce, isolate, measure, fix the root cause, add a regression test.",
      concepts: [
        "reproduce reliably first; minimal reproduction case",
        "read the actual error and stack trace; check logs before guessing",
        "bisect (git bisect, binary search in code/data) to find the introducing change",
        "inspect state: debugger breakpoints, network tab, database queries, EXPLAIN plans",
        "distinguish symptom fixes from root-cause fixes; verify the fix on the original report",
        "race conditions, stale caches, timezone and encoding bugs as classic categories",
        "performance profiling: measure before optimizing; find the hot path",
      ],
      pitfalls: [
        "changing code randomly until the symptom moves",
        "fixing in one place while the same bug lives in copies",
        "declaring fixed without re-testing the exact failing path",
      ],
    },
    {
      id: "ai-ml-integration",
      title: "AI/ML integration",
      summary:
        "LLMs and ML models are components with costs, latency and failure modes; deterministic code still owns money and truth.",
      concepts: [
        "LLM APIs: chat completions, structured output/JSON mode, tool/function calling",
        "prompt design: system instructions, few-shot examples, grounding with retrieved facts",
        "RAG: embeddings, chunking, vector search, citation of sources",
        "agents: planning loops, tool use, memory, approval gates for consequential actions",
        "deterministic engines for arithmetic/accounting; LLM explains, code computes",
        "evaluation suites for AI behavior: golden cases, regression on prompt/model change",
        "cost/latency management: model tiers, caching, streaming responses",
        "safety: prompt injection from untrusted content, output validation, PII redaction",
        "fine-tuning vs prompting vs RAG tradeoffs; on-device models for privacy/offline",
      ],
      pitfalls: [
        "letting the model invent figures, prices or facts without a verified source",
        "executing model-proposed actions (payments, deletes) without human approval",
        "no evaluation: prompt changes silently degrading quality",
      ],
    },

    {
      id: "software-lifecycle",
      title: "Software lifecycle and delivery",
      summary:
        "From idea to retired system: discovery, specification, slices, release, operation, maintenance and sunset.",
      concepts: [
        "requirements: user stories, acceptance criteria, scope boundaries, non-goals",
        "estimation: ranges not points, reference-class forecasting, slicing to reduce uncertainty",
        "vertical slices: thin end-to-end value first over horizontal layer-by-layer builds",
        "release management: staged rollout, feature flags, canary, rollback criteria",
        "maintenance: dependency updates, security patches, deprecation of old APIs/clients",
        "documentation: README, runbooks, ADRs, API docs kept with the code",
        "sunset: data export for users, redirects, communication timelines",
      ],
      pitfalls: [
        "building the full foundation for months with no usable path for the user",
        "no owner for a system after launch; knowledge in one head",
      ],
    },
    {
      id: "sre-operations",
      title: "SRE and operations",
      summary:
        "Site reliability engineering balances feature velocity with error budgets, SLOs and blameless learning from incidents.",
      concepts: [
        "SLI/SLO/SLA: measured indicators, internal objectives, contractual promises",
        "error budgets: reliability target decides release pace",
        "on-call rotations, runbooks, escalation, incident command roles",
        "capacity planning: load testing, headroom, cost per request",
        "backup/restore drills, disaster recovery RTO/RPO targets",
        "toil reduction through automation of repetitive operational work",
      ],
      pitfalls: [
        "100% uptime targets that block all change and still fail",
        "backups never restore-tested, discovered broken during the incident",
      ],
    },
  ],
};
