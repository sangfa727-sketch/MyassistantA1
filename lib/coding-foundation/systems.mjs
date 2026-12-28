// Coding foundation — computer systems knowledge (encyclopedia depth).

export const SYSTEMS_DOMAIN = {
  id: "computer-systems",
  title: "Computer Systems",
  summary:
    "How computers actually work underneath software: hardware, operating systems, compilers, concurrency and distributed systems.",
  topics: [
    {
      id: "computer-architecture",
      title: "Computer architecture",
      summary:
        "CPU, memory hierarchy and IO determine raw performance; caches and locality often matter more than algorithm tweaks.",
      concepts: [
        "CPU: cores, threads, clock, instruction pipelining, SIMD/vector units, GPU parallelism",
        "memory hierarchy: registers, L1/L2/L3 cache, RAM, SSD/NVMe, network storage; latency orders of magnitude",
        "cache locality: sequential access fast, random pointer-chasing slow; false sharing between threads",
        "virtual memory: pages, page faults, TLB, swapping thrash",
        "storage: HDD vs SSD vs NVMe, IOPS, fsync durability, write amplification",
        "64-bit addressing, endianness, alignment, floating point IEEE-754 (NaN, infinity, precision)",
        "character encoding: ASCII, UTF-8/16, Unicode code points vs grapheme clusters, normalization",
      ],
      pitfalls: [
        "comparing floats for equality; accumulating money in float",
        "assuming string length equals character count in Unicode text",
        "ignoring fsync: data written but lost on power failure",
      ],
    },
    {
      id: "operating-systems",
      title: "Operating systems",
      summary:
        "The OS multiplexes CPU, memory, files and network between processes, and defines the syscall boundary all software lives on.",
      concepts: [
        "processes vs threads; context switching; process isolation and IPC (pipes, sockets, shared memory)",
        "scheduling: preemptive, priorities, CPU affinity; load average meaning",
        "file systems: inodes, permissions (rwx, owner/group/other), links, journaling, /proc and /sys",
        "signals (SIGTERM graceful vs SIGKILL), exit codes, zombie/orphan processes",
        "systemd services, cron, environment, PATH, shell profiles",
        "containers as namespaces + cgroups over a shared kernel, not VMs; images vs containers",
        "virtualization: hypervisors, VMs, cloud instance types",
        "users, groups, sudo, SSH keys and agent forwarding risks",
      ],
      pitfalls: [
        "running production as root; one bug becomes full compromise",
        "file descriptor exhaustion from unclosed sockets/files",
        "time synchronization (NTP) drift breaking tokens and logs correlation",
      ],
    },
    {
      id: "compilers-runtimes",
      title: "Compilers, interpreters and runtimes",
      summary:
        "Source becomes running code through parsing, type checking, optimization and code generation, or interpretation/JIT at runtime.",
      concepts: [
        "lexing, parsing to AST, semantic analysis, intermediate representation, optimization, codegen",
        "ahead-of-time compilation (C, Go, Rust) vs bytecode VMs (JVM, .NET) vs JIT (V8, HotSpot)",
        "garbage collection strategies: mark-sweep, generational, reference counting and cycles",
        "linking: static vs dynamic, shared libraries, ABI compatibility",
        "build systems: make, cargo, gradle, webpack/vite bundling, incremental builds, caching",
        "transpilation (TypeScript to JS, Babel) and source maps for debugging production",
        "package managers and dependency resolution, lockfiles, supply-chain integrity (hashes, signatures)",
      ],
      pitfalls: [
        "works on my machine from unpinned dependencies or OS differences; containers/CI fix this",
        "minified production errors without source maps being unreadable",
      ],
    },
    {
      id: "concurrency-parallelism",
      title: "Concurrency and parallelism",
      summary:
        "Concurrency is dealing with many things at once; parallelism is doing them simultaneously. Shared mutable state is the root of most bugs here.",
      concepts: [
        "threads, async/await event loops, coroutines, actors, CSP channels (Go)",
        "race conditions, deadlocks, livelocks, starvation; lock ordering and timeouts",
        "mutexes, semaphores, atomic operations, lock-free structures, memory ordering",
        "producer-consumer queues as the safe hand-off pattern; backpressure",
        "idempotency and exactly-once illusions in distributed retries",
        "connection pools, thread pools, bounded queues to protect downstream systems",
        "Amdahl's law: serial fraction caps parallel speedup",
      ],
      pitfalls: [
        "check-then-act races (read balance, then deduct) without atomic update or lock",
        "unbounded queues hiding overload until memory runs out",
        "blocking the event loop with CPU work in Node/Python async servers",
      ],
    },
    {
      id: "distributed-systems",
      title: "Distributed systems",
      summary:
        "Multiple machines fail independently and networks partition; design assumes partial failure as normal.",
      concepts: [
        "CAP theorem: under partition choose consistency or availability per operation",
        "consensus (Raft/Paxos), leader election, quorum reads/writes",
        "replication: primary-replica lag, read-your-writes, monotonic reads",
        "sharding/partitioning keys, hot shards, rebalancing",
        "distributed transactions avoided via sagas and compensating actions",
        "clocks: logical clocks, vector clocks, last-write-wins dangers",
        "service discovery, health checks, load balancing algorithms, sticky sessions",
        "message queues and stream processing (Kafka): ordering per partition, consumer offsets",
        "chaos engineering and failure injection to verify resilience claims",
      ],
      pitfalls: [
        "assuming a remote call either succeeds or fails cleanly; timeouts are ambiguous",
        "two generals problem: no protocol guarantees simultaneous agreement over unreliable network",
        "clock skew making expiry/ordering logic wrong across machines",
      ],
    },
  ],
};

export const DATA_DOMAIN = {
  id: "data-engineering",
  title: "Data Engineering and Analytics",
  summary:
    "Moving, storing, transforming and analyzing data at scale, plus the statistics needed to interpret it honestly.",
  topics: [
    {
      id: "data-pipelines",
      title: "Data pipelines and warehousing",
      summary:
        "ETL/ELT pipelines move operational data into analytical stores where it can be queried without hurting production.",
      concepts: [
        "OLTP vs OLAP; row stores vs columnar stores (Parquet, ClickHouse, BigQuery)",
        "batch vs streaming ingestion; change data capture (CDC) from databases",
        "data modeling for analytics: fact/dimension tables, star schema, slowly changing dimensions",
        "dbt-style transformations with tests on data (unique, not-null, relationships)",
        "data quality: freshness, completeness, schema drift detection, quarantine bad rows",
        "orchestration (Airflow-style DAGs), backfills, idempotent pipeline runs",
        "data lake/lakehouse formats (Parquet, Iceberg, Delta) and table maintenance",
      ],
      pitfalls: [
        "analytics queries hammering the production database during peak hours",
        "silent schema changes upstream breaking downstream reports",
        "double-counting from non-idempotent re-runs and late-arriving data",
      ],
    },
    {
      id: "statistics-experimentation",
      title: "Statistics and experimentation",
      summary:
        "Averages lie, samples mislead; sound measurement separates real improvement from noise.",
      concepts: [
        "mean vs median vs percentiles (p50/p95/p99 latency); distribution shape matters",
        "variance, standard deviation, confidence intervals, statistical significance",
        "A/B testing: randomization, sample size, peeking problem, novelty effects",
        "correlation vs causation; confounding variables; Simpson's paradox",
        "funnel and cohort analysis; retention curves; survivorship bias",
        "forecasting basics: seasonality, trend, moving averages, prediction intervals",
        "accounting statistics: totals reconcile, ratios need defined denominators",
      ],
      pitfalls: [
        "declaring a winner from a tiny sample or one day of data",
        "optimizing a metric that is easy to game instead of the real outcome (Goodhart)",
      ],
    },
    {
      id: "search-recommendation",
      title: "Search and recommendation",
      summary:
        "Finding relevant items fast: inverted indexes, ranking signals, embeddings and feedback loops.",
      concepts: [
        "inverted index, tokenization, stemming, stop words, BM25 ranking",
        "facets/filters, typo tolerance (edit distance), autocomplete/prefix search",
        "vector/embeddings search for semantic similarity; hybrid keyword+vector ranking",
        "recommendation: collaborative filtering, content-based, popularity baselines",
        "ranking evaluation: precision/recall, NDCG, click-through with position bias",
        "cold start for new users/items; diversity vs relevance tradeoffs",
      ],
      pitfalls: [
        "search that only matches exact strings users do not type",
        "feedback loops amplifying already-popular items until catalog diversity dies",
      ],
    },
  ],
};
