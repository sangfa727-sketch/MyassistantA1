# A1 Authentication Foundation

## Status

Implementation planning and security-boundary definition. This document does not enable authentication in production and does not change database schemas.

## Target architecture

- Identity provider: Neon Managed Better Auth on the dedicated `a1-auth-dev` Neon branch.
- Next.js integration: current Managed Better Auth package `@neon/auth`, using the Next.js server and browser adapters.
- Server API: `/api/auth/[...path]` proxies to the managed auth service.
- Server authorization: every protected API obtains the verified Better Auth session server-side. Browser-provided user IDs, session IDs, memory, roles, and ownership claims are untrusted.
- Data isolation: application records are scoped by the verified authenticated user ID. A valid login alone is not sufficient; every read, insert, update, and delete must enforce ownership.
- Hosting: GitHub Pages remains a static-only option. Auth and chat APIs require a server-capable Next.js deployment. Do not silently change production hosting.

## Existing boundary that must be replaced carefully

The existing chat API uses an anonymous, signed per-chat session cookie. That cookie is not a user identity. It must not be promoted into an account credential or treated as proof of ownership.

The current `a1_sessions` and `a1_messages` data model is session-scoped and does not currently provide authenticated user ownership. Do not expose old anonymous sessions to newly authenticated accounts by guessing or accepting a client-supplied owner ID.

## Implementation sequence

1. Add the supported Neon Managed Better Auth SDK and lockfile update; keep all existing dependencies and scripts.
2. Add server and browser auth clients, with fail-closed environment validation and the catch-all auth route.
3. Add Burmese-first sign-up, sign-in, sign-out, email verification, forgot-password, and reset-password screens using the documented SDK methods.
4. Add a server-only session helper and protect account pages and private APIs.
5. Design a reversible, additive user-ownership migration for chat sessions/messages. Preflight the development branch first; never apply to production without a separate explicit approval.
6. Enforce authenticated ownership in every chat data operation. Do not allow cross-user access through guessed UUIDs, stale cookies, or client-supplied IDs.
7. Add real-browser E2E coverage for registration, verification/reset flows, session persistence, logout, unauthenticated API rejection, and two-user isolation.
8. Verify build, unit tests, browser E2E, security audit, and exact commit SHA before proposing a PR merge.

## Configuration

Required server-only variables for the Next.js server integration:

- `NEON_AUTH_BASE_URL`: the Auth URL belonging to the active development branch.
- `NEON_AUTH_COOKIE_SECRET`: a random secret with at least 32 bytes of entropy.

Never expose either variable through a `NEXT_PUBLIC_*` variable, source code, committed dotenv file, logs, or client responses. Local and CI values must be configured through a secret manager. Keep production values separate from development values.

## Security and rollout constraints

- Trusted origins must be exact HTTPS origins for the intended app environments; do not use wildcards.
- Keep sign-up/email-verification policy aligned with the managed auth configuration.
- Never treat email address, browser storage, or a submitted user ID as authorization.
- Preserve existing anonymous note/local-first behavior until authenticated migration and compatibility are verified.
- No production database/schema/data changes, production deployment, or hosting switch in this foundation PR.
- No Robot rendering/animation changes.

## Acceptance criteria

- Auth requests fail closed when server configuration is absent or invalid.
- Auth endpoints use the documented SDK handler; credentials remain server-only.
- Protected server routes derive identity only from a verified server session.
- No user can read or mutate another user's records, including by substituting IDs.
- Password reset and verification links resolve to real application routes, not a 404.
- CI and browser E2E prove the actual flows, not just component rendering.
