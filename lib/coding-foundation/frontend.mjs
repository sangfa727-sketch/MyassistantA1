// Coding foundation — frontend engineering knowledge.

export const FRONTEND_DOMAIN = {
  id: "frontend",
  title: "Frontend Engineering",
  summary:
    "Building the user-facing side of web and mobile apps: rendering, state, forms, performance and accessibility.",
  topics: [
    {
      id: "rendering-models",
      title: "Rendering models",
      summary:
        "CSR renders in the browser, SSR renders HTML on the server per request, SSG pre-renders at build time; hybrids mix them per route.",
      concepts: [
        "client-side rendering (SPA): fast navigation, slower first paint, SEO needs care",
        "server-side rendering: fast first paint and SEO, server cost per request",
        "static site generation: fastest and cheapest, content fixed at build time",
        "incremental static regeneration and streaming SSR",
        "hydration: attaching interactivity to server HTML; hydration mismatch errors",
        "progressive enhancement: core works without JavaScript",
      ],
      pitfalls: [
        "using Date.now()/random during SSR causing hydration mismatches",
        "shipping a heavy SPA bundle for a mostly-static marketing page",
      ],
    },
    {
      id: "component-frameworks",
      title: "Component frameworks (React, Vue, Svelte, Angular)",
      summary:
        "UI is a function of state: components receive props, hold state, and re-render when state changes.",
      concepts: [
        "components, props (down), events/callbacks (up), composition over inheritance",
        "state: local, lifted, context, external stores (zustand/redux/pinia)",
        "effects and lifecycle; cleanup of subscriptions, timers, listeners",
        "lists and keys; controlled vs uncontrolled inputs",
        "routing: nested routes, params, guards, code splitting per route",
        "server components vs client components (Next.js App Router)",
        "forms: validation, error display, optimistic updates, pending states",
        "data fetching: cache, revalidation, loading/error/empty states (SWR/React Query)",
      ],
      pitfalls: [
        "stale closures capturing old state in effects and timers",
        "index-as-key breaking list item state on reorder",
        "fetch waterfalls: sequential requests that could be parallel",
        "every keystroke re-rendering the whole tree without memoization boundaries",
      ],
    },
    {
      id: "ui-ux-design",
      title: "UI/UX design fundamentals",
      summary:
        "Premium interfaces are clear, consistent, fast-feeling and forgiving; every visible control must do what it promises.",
      concepts: [
        "visual hierarchy: size, weight, color, spacing guide the eye",
        "spacing scale and alignment grid; consistent radii, shadows, icon style",
        "typography scale, line height, readable measure (45-75 chars)",
        "color systems: semantic tokens (surface, text, muted, accent, danger), dark mode pairs",
        "touch targets at least 44px; thumb reach on mobile; bottom navigation",
        "states for every screen: loading, empty, error, success, disabled, offline",
        "feedback: pressed states, spinners/skeletons, toasts, undo instead of confirm dialogs",
        "motion: short (150-300ms), purposeful, respects reduced-motion; no layout jumping",
        "one primary action per screen; destructive actions separated and confirmed",
        "compact density for pro tools vs spacious density for consumer apps",
        "never show controls that cannot perform their action yet",
        "overlays must not cover or block the content beneath them",
      ],
      pitfalls: [
        "browser-native select/prompt/alert styling breaking the design language",
        "raw markup or placeholder examples shown to end users",
        "duplicated navigation entries for the same destination",
        "tiny tap targets and hover-only interactions on touch devices",
      ],
    },
    {
      id: "frontend-performance",
      title: "Frontend performance",
      summary:
        "Perceived speed comes from small bundles, cached assets, instant feedback and avoiding main-thread blocking.",
      concepts: [
        "Core Web Vitals: LCP (largest paint), INP (interaction latency), CLS (layout shift)",
        "bundle splitting, lazy loading routes/components, tree shaking",
        "image optimization: modern formats (WebP/AVIF), responsive sizes, lazy loading",
        "caching: hashed static assets cache-first, HTML network-first, service workers/PWA offline",
        "debounce/throttle input; virtualize long lists",
        "avoid layout thrash: batch DOM reads and writes; transform/opacity animations",
        "prefetching likely next routes/data",
      ],
      pitfalls: [
        "service worker re-downloading all chunks on every open, freezing first interaction",
        "uncompressed hero images/videos delaying first paint",
        "third-party scripts blocking the main thread",
      ],
    },
    {
      id: "accessibility-i18n",
      title: "Accessibility and internationalization",
      summary:
        "Apps must work with keyboards, screen readers, other languages, scripts and number/date formats.",
      concepts: [
        "semantic HTML first; aria only where semantics are missing",
        "focus visible, focus trapping in modals, skip links, heading order",
        "color contrast 4.5:1 for text; never encode meaning by color alone",
        "i18n: message catalogs, plural rules, RTL layouts, locale dates/numbers/currency",
        "complex scripts (e.g. Myanmar, Thai): font support, line breaking, input methods",
        "Burmese digits and mixed-script input normalization where relevant",
      ],
      pitfalls: [
        "hard-coded strings that cannot be translated later",
        "dates formatted by string slicing instead of locale APIs",
      ],
    },
    {
      id: "mobile-apps",
      title: "Mobile apps",
      summary:
        "Native (Swift/Kotlin), cross-platform (React Native, Flutter) and PWA each trade reach, performance and cost differently.",
      concepts: [
        "PWA: installable web app, offline via service worker, no app store",
        "React Native / Flutter: one codebase, native widgets/rendering, store distribution",
        "native: full platform APIs and performance, two codebases",
        "offline-first: local database (SQLite/IndexedDB), sync queues, conflict resolution",
        "push notifications, deep links, app lifecycle (background/foreground)",
        "store review rules, signing, versioning, over-the-air updates",
      ],
      pitfalls: [
        "assuming constant connectivity; every mobile flow needs an offline answer",
        "storing secrets in the app bundle where anyone can extract them",
      ],
    },

    {
      id: "browser-internals",
      title: "Browser internals",
      summary:
        "Parsing HTML/CSS, building DOM/CSSOM, layout, paint and compositing explain most frontend performance behavior.",
      concepts: [
        "critical rendering path: HTML parse, CSS block rendering, JS blocks parsing unless async/defer",
        "layout/reflow vs paint vs composite; transform/opacity skip layout",
        "event loop in the browser: tasks, microtasks, requestAnimationFrame, idle callbacks",
        "storage: cookies, localStorage, sessionStorage, IndexedDB, Cache API — sizes and eviction",
        "same-origin policy, sandboxing iframes, postMessage between origins",
        "devtools: elements, network waterfall, performance profiler, memory heap snapshots",
        "web workers for CPU work off the main thread; service workers for offline/cache control",
      ],
      pitfalls: [
        "localStorage for large/offline data: synchronous, small, string-only — IndexedDB fits",
        "memory leaks from detached DOM nodes and forgotten event listeners",
      ],
    },
    {
      id: "design-systems",
      title: "Design systems",
      summary:
        "A design system is tokens, components and guidelines that keep many screens feeling like one product.",
      concepts: [
        "design tokens: color, spacing, radius, shadow, typography as named variables",
        "component library with variants and states documented (Storybook-style)",
        "icon systems: consistent stroke/grid, SVG sprites, accessible labels",
        "layout primitives: stack, cluster, grid, sidebar patterns",
        "theming: light/dark/high-contrast from the same tokens",
        "versioning and adoption: breaking visual changes communicated like API changes",
      ],
      pitfalls: [
        "one-off inline styles per screen drifting into visual inconsistency",
        "components that look right but lack focus/disabled/error states",
      ],
    },
  ],
};
