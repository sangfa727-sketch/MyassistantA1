// Coding foundation — backend engineering knowledge.

export const BACKEND_DOMAIN = {
  id: "backend",
  title: "Backend Engineering",
  summary:
    "Server-side systems: APIs, databases, authentication, background work, files, payments and reliability.",
  topics: [
    {
      id: "api-design",
      title: "API design",
      summary:
        "APIs are contracts: REST over HTTP/JSON is the default; GraphQL, gRPC and WebSockets fit specific shapes of problem.",
      concepts: [
        "REST: resources, nouns in URLs, HTTP verbs, status codes (200/201/400/401/403/404/409/422/500)",
        "request/response JSON schemas; validation at the boundary; consistent error shape",
        "pagination (cursor vs offset), filtering, sorting, sparse fields",
        "versioning: URL/header version, backward-compatible changes, deprecation",
        "idempotency keys for safe retries of POST/payment operations",
        "GraphQL: client-shaped queries, N+1 resolver risk, persisted queries",
        "gRPC/Protobuf: typed binary RPC for service-to-service; WebSockets/SSE for realtime push",
        "rate limiting, request size limits, timeouts, CORS policy",
        "OpenAPI/Swagger documentation generated from the contract",
      ],
      pitfalls: [
        "returning 200 with an error body, or leaking stack traces/SQL in errors",
        "breaking changes shipped without versioning, breaking old mobile clients",
        "unbounded list endpoints returning whole tables",
      ],
    },
    {
      id: "databases",
      title: "Databases and data modeling",
      summary:
        "Relational databases (PostgreSQL/MySQL/SQLite) are the default; document, key-value, search and vector stores solve narrower problems.",
      concepts: [
        "schema design: entities, relationships (1:1, 1:N, M:N via join tables), constraints in the DB",
        "indexes for query patterns; covering/composite indexes; index cost on writes",
        "transactions: atomic multi-row writes, isolation levels, deadlocks, optimistic locking (version column)",
        "migrations: ordered, reviewed, backward-compatible expand-then-contract changes",
        "connection pooling; serverless HTTP drivers vs persistent connections",
        "row-level security (RLS) enforcing per-user/per-tenant access in the database itself",
        "soft delete vs hard delete; audit columns (created_at/by, updated_at/by)",
        "backups, point-in-time recovery, restore drills; replication and read replicas",
        "Redis: cache, sessions, queues, pub/sub; Elasticsearch: full-text search; vector DB: embeddings",
        "multi-tenancy: shared schema with tenant_id + RLS vs schema/database per tenant",
      ],
      pitfalls: [
        "money stored as float; use integer minor units or NUMERIC",
        "no unique constraint where the domain requires uniqueness (race creates duplicates)",
        "migrations applied to the wrong environment/branch",
        "trusting client-supplied tenant/user ids instead of deriving from the session",
      ],
    },
    {
      id: "auth-security-backend",
      title: "Authentication and authorization",
      summary:
        "Authentication proves who you are; authorization decides what you may do. Both belong on the server, enforced on every request.",
      concepts: [
        "password hashing: bcrypt/argon2 with salt; never store or log plaintext passwords",
        "sessions: signed HttpOnly Secure SameSite cookies; JWT access + refresh token rotation",
        "OAuth 2.0 / OpenID Connect: Google/Apple sign-in, authorization code + PKCE flow",
        "email/SMS OTP codes: short expiry, attempt limits, single use",
        "RBAC (roles) and ABAC (attributes); permission checks per resource, not per page",
        "multi-factor authentication (TOTP, passkeys/WebAuthn)",
        "account recovery flows that do not leak whether an account exists",
        "API keys for machines: hashed at rest, scoped, rotatable, revocable",
      ],
      pitfalls: [
        "authorization checked in the UI only, API left open (IDOR: changing an id reads others' data)",
        "JWTs that never expire or cannot be revoked after logout/password change",
        "session fixation and missing cookie flags",
      ],
    },
    {
      id: "background-work",
      title: "Background jobs, queues and scheduling",
      summary:
        "Slow or retryable work (email, reports, image processing, webhooks) belongs in queues, not in the request path.",
      concepts: [
        "job queues (BullMQ, Celery, Sidekiq, cloud queues): enqueue, worker, retry with backoff",
        "cron/scheduled jobs: idempotent runs, locking to avoid double execution",
        "webhooks: verify signatures, respond fast, process async, handle duplicates",
        "event-driven design: domain events, outbox pattern for reliable publishing",
        "dead-letter queues and alerting on repeated failure",
        "long-running workflows: state machines with resumable steps",
      ],
      pitfalls: [
        "sending email inside the request, making users wait and losing mail on crash",
        "retries without idempotency double-charging or double-sending",
      ],
    },
    {
      id: "files-media-payments",
      title: "Files, media and payments",
      summary:
        "Uploads go to object storage with validation; payments go through providers with webhooks as the source of truth.",
      concepts: [
        "object storage (S3/R2/GCS): presigned upload/download URLs, lifecycle rules, CDN delivery",
        "upload validation: size, type sniffing, virus scan, image re-encode/strip metadata",
        "image/video processing pipelines: thumbnails, transcode, responsive variants",
        "payment providers (Stripe etc.): checkout sessions, payment intents, refunds, disputes",
        "webhook-verified payment state; never trust the browser success redirect alone",
        "double-entry thinking for money movement: every debit has a credit; ledger audit trail",
        "invoices, receipts, tax rules per jurisdiction",
      ],
      pitfalls: [
        "serving user uploads from the app domain enabling stored XSS",
        "marking orders paid from client callbacks without webhook confirmation",
      ],
    },
    {
      id: "reliability-observability",
      title: "Reliability and observability",
      summary:
        "Production systems fail; logs, metrics, traces, health checks and graceful degradation decide how fast you recover.",
      concepts: [
        "structured logging with request ids; log levels; no secrets/PII in logs",
        "metrics: latency, error rate, throughput, saturation; alerting on symptoms",
        "distributed tracing across services; error tracking (Sentry-style)",
        "health/readiness endpoints; graceful shutdown draining connections",
        "timeouts, retries with jitter, circuit breakers, bulkheads",
        "caching layers and invalidation; CDN; database read scaling",
        "feature flags for safe rollout and instant disable",
        "incident response: rollback first, root-cause after; postmortems without blame",
      ],
      pitfalls: [
        "no timeout on downstream calls, one slow dependency freezing everything",
        "retry storms amplifying an outage",
        "deploying without a rollback path",
      ],
    },

    {
      id: "caching-strategies",
      title: "Caching strategies",
      summary:
        "Caching trades freshness for speed; the hard part is invalidation, not storage.",
      concepts: [
        "cache layers: browser, CDN, reverse proxy, application (Redis), database buffer pool",
        "strategies: cache-aside, read-through, write-through, write-behind",
        "TTL expiry vs explicit invalidation vs versioned keys",
        "stampede protection: request coalescing, stale-while-revalidate, early refresh",
        "negative caching for not-found results; cache key design including tenant/locale",
        "HTTP caching: cache-control, etag/If-None-Match, immutable hashed assets",
      ],
      pitfalls: [
        "caching per-user data under a shared key, leaking it to other users",
        "no invalidation on write: users seeing stale balances/prices after acting",
      ],
    },
    {
      id: "domain-business-logic",
      title: "Business domain logic",
      summary:
        "Real systems encode money, stock, orders and permissions; invariants must hold under concurrency and partial failure.",
      concepts: [
        "order lifecycle state machines: draft, confirmed, paid, shipped, cancelled with guarded transitions",
        "inventory: stock on hand vs reserved vs available; oversell prevention with atomic decrements",
        "pricing: discounts, tax, rounding rules defined once, integer minor units",
        "double-entry ledger: balanced journals, reversal entries instead of edits, period closing",
        "audit trails: who changed what from what to what, append-only",
        "approval workflows: maker-checker, thresholds, escalation, evidence records",
        "idempotent operations and exactly-once effects via unique keys and state checks",
      ],
      pitfalls: [
        "editing historical financial records instead of posting reversals",
        "stock checked in UI but not atomically reserved server-side, overselling under race",
      ],
    },
  ],
};
