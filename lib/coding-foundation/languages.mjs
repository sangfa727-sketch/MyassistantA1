// Coding foundation — programming languages knowledge.
// Knowledge only: what each language is, how it works, where it fits,
// its core concepts and common pitfalls. Process, rules and evaluation
// are intentionally defined later, not in this module.

export const LANGUAGES_DOMAIN = {
  id: "languages",
  title: "Programming Languages",
  summary:
    "How programming languages work, how they differ, and what each major language is used for.",
  topics: [
    {
      id: "language-concepts",
      title: "Core language concepts",
      summary:
        "Variables, types, control flow, functions, scope, memory and error handling are the shared foundation of every language.",
      concepts: [
        "variables and assignment",
        "primitive types: number, string, boolean, null/undefined",
        "composite types: array/list, object/dict/map, set, tuple",
        "conditionals and loops",
        "functions: parameters, return values, closures, recursion",
        "scope: global, module, function, block; lexical vs dynamic",
        "mutability vs immutability and reference vs value semantics",
        "exceptions and error propagation",
        "static vs dynamic typing, strong vs weak typing",
        "compiled vs interpreted vs JIT execution",
        "garbage collection vs manual memory management",
        "synchronous vs asynchronous execution, event loop, threads, processes",
      ],
      pitfalls: [
        "floating point money arithmetic (0.1 + 0.2 !== 0.3); use integer minor units or decimal types",
        "reference sharing: mutating a shared object/array changes it everywhere",
        "off-by-one errors in loops and slicing",
        "timezone-naive dates; store UTC, display local",
        "string concatenation in loops and unescaped user input",
      ],
    },
    {
      id: "python",
      title: "Python",
      summary:
        "Readable, batteries-included language dominant in scripting, data, AI/ML, automation and backends (Django, FastAPI, Flask).",
      concepts: [
        "indentation-based blocks, dynamic typing with optional type hints",
        "list/dict/set comprehensions, generators and iterators",
        "classes, dataclasses, dunder methods, decorators, context managers (with)",
        "virtual environments and pip; pyproject.toml packaging",
        "asyncio for async IO; GIL limits CPU parallelism in threads, multiprocessing for CPU work",
        "standard library: pathlib, json, sqlite3, http, datetime, decimal, re",
        "data stack: numpy, pandas; AI stack: PyTorch, transformers, scikit-learn",
        "testing with pytest; lint/format with ruff/black; typing with mypy",
      ],
      pitfalls: [
        "mutable default arguments def f(x=[]) shared across calls",
        "late-binding closures in loops",
        "bare except swallowing real errors",
        "blocking calls inside async code freezing the event loop",
      ],
    },
    {
      id: "javascript-typescript",
      title: "JavaScript and TypeScript",
      summary:
        "The language of the web browser and, via Node.js, of servers, tooling and mobile (React Native). TypeScript adds static types.",
      concepts: [
        "prototype-based objects, classes as syntax over prototypes",
        "closures, hoisting, this binding, arrow functions",
        "event loop: call stack, microtasks (promises), macrotasks (timers)",
        "promises and async/await; fetch API",
        "modules: ESM import/export vs CommonJS require",
        "TypeScript: interfaces, generics, union/intersection types, type narrowing, strict mode",
        "DOM APIs, events, forms; JSON as the native data format",
        "npm/pnpm/yarn, package.json, lockfiles, semver",
        "Node.js: fs, http, streams, buffers, process, environment variables",
      ],
      pitfalls: [
        "== coercion surprises; use ===",
        "unhandled promise rejections and missing await",
        "this loss when passing methods as callbacks",
        "mutating state objects in React instead of creating new references",
        "XSS via innerHTML with unescaped data",
      ],
    },
    {
      id: "sql",
      title: "SQL",
      summary:
        "Declarative language for relational data: define schema, insert, query with joins/aggregation, update and delete transactionally.",
      concepts: [
        "tables, rows, columns, primary keys, foreign keys, unique/check constraints",
        "SELECT, WHERE, JOIN (inner/left/right/full), GROUP BY, HAVING, ORDER BY, LIMIT",
        "aggregate functions: count, sum, avg, min, max; window functions",
        "indexes: B-tree, composite, partial; query plans (EXPLAIN)",
        "transactions and ACID; isolation levels and locking",
        "normalization (1NF-3NF) vs deliberate denormalization",
        "migrations: versioned, forward-only schema changes",
        "parameterized queries to prevent SQL injection",
      ],
      pitfalls: [
        "N+1 queries from ORMs loading relations row by row",
        "missing index on foreign keys and filtered columns",
        "NULL semantics: NULL = NULL is not true; use IS NULL / IS NOT DISTINCT FROM",
        "updating without WHERE; deleting without a transaction or backup",
      ],
    },
    {
      id: "html-css",
      title: "HTML and CSS",
      summary:
        "HTML structures content semantically; CSS lays it out and styles it responsively across screen sizes.",
      concepts: [
        "semantic elements: header, nav, main, section, article, form, button vs div",
        "forms: input types, labels, validation attributes, autocomplete",
        "accessibility: alt text, aria roles, focus order, contrast ratios",
        "box model, flexbox, grid, positioning, stacking context and z-index",
        "responsive design: media queries, fluid units (rem, %, vw, clamp), mobile-first",
        "custom properties (CSS variables), cascade, specificity, inheritance",
        "transitions, transforms, animations; prefers-reduced-motion",
        "dark mode via prefers-color-scheme and theme variables",
      ],
      pitfalls: [
        "clickable divs instead of buttons (keyboard/screen-reader inaccessible)",
        "fixed pixel widths breaking small screens; horizontal overflow",
        "z-index wars from unmanaged stacking contexts",
        "layout shift from images without dimensions",
      ],
    },
    {
      id: "shell-and-systems-languages",
      title: "Shell, Go, Rust, Java/Kotlin, Swift, PHP, Ruby, C/C++",
      summary:
        "Each ecosystem has a home ground; knowing where each fits prevents wrong-tool choices.",
      concepts: [
        "shell (bash): pipes, redirection, exit codes, quoting, scripting automation",
        "Go: compiled, goroutines/channels, strong for network services and CLI tools",
        "Rust: ownership/borrow checker, memory safety without GC, systems and WASM",
        "Java/Kotlin: JVM ecosystem, Android (Kotlin), enterprise backends (Spring)",
        "Swift: iOS/macOS apps; Dart/Flutter: cross-platform mobile",
        "PHP: WordPress and much of the web (Laravel); Ruby: Rails rapid web apps",
        "C/C++: operating systems, embedded, games, performance-critical code",
        "WebAssembly: compiled code running in the browser at near-native speed",
      ],
      pitfalls: [
        "unquoted shell variables splitting on spaces and globbing",
        "choosing a language for fashion instead of ecosystem, hiring and library fit",
      ],
    },
    {
      id: "data-structures-algorithms",
      title: "Data structures and algorithms",
      summary:
        "Choosing the right structure decides whether code scales; Big-O describes how cost grows with input size.",
      concepts: [
        "array (O(1) index), linked list, stack, queue, hash map/set (O(1) average lookup)",
        "tree, binary search tree, heap/priority queue, trie, graph (adjacency list/matrix)",
        "sorting: quicksort/mergesort O(n log n); binary search O(log n)",
        "BFS/DFS traversal, shortest path (Dijkstra), dynamic programming, greedy",
        "recursion and divide-and-conquer; memoization",
        "time vs space tradeoffs; caching",
        "string algorithms, parsing, regular expressions and their limits",
      ],
      pitfalls: [
        "linear scans inside loops creating accidental O(n^2)",
        "recursion depth overflow on deep inputs",
        "catastrophic regex backtracking on untrusted input",
      ],
    },

    {
      id: "programming-paradigms",
      title: "Programming paradigms",
      summary:
        "Imperative, object-oriented, functional and declarative styles are tools; most production code mixes them deliberately.",
      concepts: [
        "object-oriented: encapsulation, inheritance vs composition, polymorphism, interfaces",
        "functional: pure functions, immutability, map/filter/reduce, pattern matching, algebraic data types",
        "declarative: SQL, HTML/CSS, infrastructure as code — describe what, not how",
        "event-driven and reactive programming: streams, observables, signals",
        "metaprogramming: macros, reflection, code generation and their debugging cost",
        "design patterns: factory, adapter, strategy, observer, repository, dependency injection",
        "anti-patterns: god object, spaghetti code, golden hammer, premature optimization",
      ],
      pitfalls: [
        "deep inheritance hierarchies that break when requirements change sideways",
        "pattern worship: adding layers that solve no present problem",
      ],
    },
    {
      id: "regular-expressions-parsing",
      title: "Regular expressions and parsing",
      summary:
        "Regex matches patterns in text; parsers handle nested structure. Knowing the boundary prevents fragile hacks.",
      concepts: [
        "character classes, quantifiers (greedy vs lazy), groups, alternation, anchors, lookahead",
        "flags: case-insensitive, multiline, dotall, unicode",
        "grammars and recursive descent parsing for nested formats (JSON, expressions, templates)",
        "serialization formats: JSON, YAML, TOML, CSV, XML, Protobuf, MessagePack — human vs machine tradeoffs",
        "escaping rules per context: SQL, HTML, shell, URL, JSON each differ",
      ],
      pitfalls: [
        "parsing HTML with regex; nested tags break it — use a DOM parser",
        "catastrophic backtracking regexes as a denial-of-service vector",
      ],
    },
  ],
};
