# Accounting Neon Auth Hosting Boundary

## Status

Architecture gate discovered during the Neon Auth SDK integration preflight. No application code, dependency manifest, lockfile, Neon configuration, production database, or deployment has been changed by this document.

## Verified repository facts

- The application is a Next.js App Router project.
- `next.config.ts` enables `output: "export"` when `GITHUB_PAGES=true`, and applies a repository `basePath`.
- GitHub Pages serves the exported static site. It does not execute Next.js Route Handlers, middleware, or server components at request time.
- The current CI runs `npm ci`, unit tests, and `next build`; it does not establish a production Node.js API host.
- The existing `resolveAccountingJournalAuthorization` contract expects a trusted server-side session reader and a trusted server-side membership loader. It intentionally rejects client-supplied identity or membership.
- Neon Managed Better Auth is provisioned on Development project `tiny-dream-67171265`, branch `br-hidden-hall-b42clsp6` (`a1-fx-reservation-dev`), database `neondb`. This is a service-level provision only: the current `main` branch has no `@neon/auth` dependency or application Auth routes. Previously observed settings included email/password sign-up enabled, localhost allowed, and no explicit trusted origins; re-read live settings before relying on them or changing them. This is Development-only configuration; do not copy it to Production.
- The Neon Auth base URL and cookie secret are runtime configuration. Do not commit either secret or a generated cookie secret to Git.

## Consequence

Adding `@neon/auth` and creating `app/api/auth/[...path]/route.ts` alone would not make the API available on the GitHub Pages deployment. A static export cannot execute the server handler. The existing server-side accounting identity resolver also cannot safely run in a browser.

Therefore, do not wire Accounting sign-in, journal mutations, or tenant/book authorization to a Pages-only deployment and do not treat a browser-provided user ID, JWT payload, tenant ID, book ID, or membership object as trusted authorization evidence.

## Required hosting decision

Before enabling server-side Neon Auth integration, choose and document a real server runtime for the A1 API:

1. **Portable Node.js API on an owned VPS/container** — preferred for long-term portability. Keep the Next.js/static frontend on GitHub Pages if desired, and deploy the server API separately. Define a stable API origin, HTTPS, CORS/credentials policy, cookie domain/SameSite strategy, health checks, secret injection, and deployment/rollback process.
2. **Managed Next.js server hosting** — can run Route Handlers and middleware, but must be evaluated against portability, cost, and the user's hosting preference.
3. **Single-origin reverse proxy** — serve static assets and proxy only server API/auth paths to the Node.js backend. This can simplify secure cookies and same-origin requests.

Do not select a hosting provider or change deployment configuration without an explicit decision.

## Implementation sequence after hosting is selected

1. Pin a supported `@neon/auth` release and generate the npm lockfile with npm itself; commit both manifest and lockfile together.
2. Add a lazy server-side Neon Auth factory and the Auth catch-all Route Handler in the selected server runtime. Missing environment variables must fail closed at request time, not leak secrets or silently fall back to anonymous chat identity.
3. Keep A1 anonymous chat sessions separate from Neon Auth sessions.
4. Integrate the verified Neon Auth session reader with `resolveAccountingJournalAuthorization`.
5. Implement a trusted membership repository only after inspecting and approving the exact tenant/book membership data model. Never accept membership from the browser.
6. Test sign-up/sign-in/sign-out/session restoration, invalid/expired sessions, cross-user and cross-book denial, permission denial, CSRF/origin behavior, cookie handling, and API outage behavior.
7. Keep journal persistence and production schema changes behind their own read-only preflight and explicit approval gates.

## Current non-goals

- No production Neon Auth enablement or configuration change.
- No production migration, schema, RLS, grants, or data changes.
- No journal write API exposure.
- No modification to GitHub Pages deployment.
- No modification to the existing anonymous Chat authentication.
- No changes to the Robot 3D rendering or animation.
