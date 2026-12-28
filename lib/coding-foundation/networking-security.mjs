// Coding foundation — networking and security knowledge.

export const NETWORKING_DOMAIN = {
  id: "networking",
  title: "Networking",
  summary:
    "How data moves between browsers, servers and services: DNS, TCP/IP, HTTP, TLS, and the failure modes in between.",
  topics: [
    {
      id: "internet-stack",
      title: "Internet stack: IP, TCP, UDP, DNS",
      summary:
        "IP addresses route packets; TCP gives reliable ordered streams, UDP gives fast unreliable datagrams; DNS maps names to addresses.",
      concepts: [
        "IPv4/IPv6 addresses, subnets, NAT, private vs public ranges",
        "ports and sockets; well-known ports (80 HTTP, 443 HTTPS, 22 SSH, 5432 PostgreSQL)",
        "TCP handshake, retransmission, congestion control; UDP for DNS, media, games, QUIC",
        "DNS records: A/AAAA, CNAME, MX, TXT (SPF/DKIM/DMARC), TTL and propagation",
        "latency vs bandwidth; round trips dominate perceived speed on mobile networks",
        "proxies and reverse proxies; load balancers (L4 vs L7); CDNs and edge caching",
        "firewalls, security groups, VPNs, private networking between services",
      ],
      pitfalls: [
        "assuming the network is reliable/fast; every call needs timeout and retry policy",
        "DNS changes expected to be instant despite TTL caching",
      ],
    },
    {
      id: "http-tls",
      title: "HTTP and TLS",
      summary:
        "HTTP is the application protocol of the web; TLS encrypts it and authenticates the server via certificates.",
      concepts: [
        "methods and semantics: GET/HEAD safe, PUT/DELETE idempotent, POST neither",
        "status code families: 2xx success, 3xx redirect/cache, 4xx client, 5xx server",
        "headers: content-type, cache-control, etag, authorization, cookie/set-cookie",
        "HTTP/1.1 keep-alive, HTTP/2 multiplexing, HTTP/3 over QUIC",
        "TLS handshake, certificates, CA chain, SNI, HSTS; Let's Encrypt automation",
        "CORS: same-origin policy, preflight, credentials mode",
        "cookies: domain/path scoping, HttpOnly, Secure, SameSite (Lax/Strict/None)",
        "WebSockets upgrade, Server-Sent Events, long polling tradeoffs",
        "compression: gzip/brotli; content negotiation",
      ],
      pitfalls: [
        "mixed content: HTTPS page loading HTTP assets, blocked by browsers",
        "wildcard CORS with credentials, rejected or dangerously permissive",
        "cache-control missing on HTML, users stuck on stale app versions",
      ],
    },
    {
      id: "realtime-and-messaging",
      title: "Realtime and messaging systems",
      summary:
        "Chat, presence, live updates and notifications need push channels plus durable storage and ordering guarantees.",
      concepts: [
        "WebSocket rooms/channels, presence, heartbeat and reconnection with backoff",
        "message ordering, deduplication, at-least-once vs exactly-once delivery",
        "pub/sub brokers (Redis, NATS, Kafka): topics, consumer groups, offsets, replay",
        "push notifications: APNs/FCM, web push, permission prompts, silent vs alert",
        "email delivery: SMTP, SPF/DKIM/DMARC, bounce/complaint handling, transactional providers",
        "SMS/OTP delivery costs, rate limits, fraud (SMS pumping) defenses",
      ],
      pitfalls: [
        "treating push notification as guaranteed delivery; always sync state on open",
        "unbounded reconnect loops hammering the server after an outage",
      ],
    },

    {
      id: "network-troubleshooting",
      title: "Network troubleshooting",
      summary:
        "Layer-by-layer diagnosis: DNS, connectivity, TLS, HTTP, then application — each with its own tool.",
      concepts: [
        "dig/nslookup for DNS answers and TTL; curl -v for HTTP/TLS handshake detail",
        "ping/traceroute/mtr for reachability and path; packet loss vs latency",
        "status code reading: 502/503/504 gateway vs origin failures",
        "MTU/fragmentation, IPv6 fallback delays, captive portals on mobile networks",
        "rate limits and 429 handling with Retry-After and exponential backoff",
      ],
      pitfalls: [
        "blaming code for DNS/TLS/certificate expiry failures",
        "retrying non-idempotent requests blindly after timeouts",
      ],
    },
  ],
};

export const SECURITY_DOMAIN = {
  id: "security",
  title: "Application Security",
  summary:
    "Protecting users and data: the classic vulnerability classes, cryptography basics, and secure handling of secrets and input.",
  topics: [
    {
      id: "vulnerability-classes",
      title: "Vulnerability classes (OWASP)",
      summary:
        "Most breaches come from a short list of well-known flaw classes; each has a standard defense.",
      concepts: [
        "injection (SQL/command): parameterized queries, never string-build queries",
        "XSS: escape output by context, sanitize HTML, Content-Security-Policy",
        "CSRF: SameSite cookies, anti-CSRF tokens for cookie-authenticated writes",
        "broken access control / IDOR: authorize every object access server-side",
        "SSRF: validate and allowlist outbound URLs from user input",
        "path traversal and unsafe file upload: canonicalize paths, validate types",
        "insecure deserialization, prototype pollution (JS), mass assignment",
        "security headers: CSP, HSTS, X-Content-Type-Options, frame-ancestors",
        "dependency vulnerabilities: lockfiles, audit, timely updates, minimal dependencies",
        "rate limiting and lockout against credential stuffing and brute force",
      ],
      pitfalls: [
        "rolling your own crypto or auth token format",
        "hiding admin UI but leaving admin API endpoints unprotected",
        "verbose errors revealing schema, versions and file paths",
      ],
    },
    {
      id: "cryptography",
      title: "Cryptography basics",
      summary:
        "Hashing, encryption, signing and key management are different tools; using the right one matters more than strength settings.",
      concepts: [
        "hashing (SHA-256) for integrity; password hashing (bcrypt/argon2) with salt and cost",
        "symmetric encryption (AES-GCM) for data; asymmetric (RSA/ECDSA/Ed25519) for identity",
        "digital signatures and HMAC for webhook/API authenticity",
        "TLS as transport encryption; encryption at rest for disks/databases",
        "end-to-end encryption: keys on devices, server cannot read content; key backup tradeoffs",
        "secrets management: environment/secret stores, rotation, least-privilege access",
        "randomness: CSPRNG for tokens/ids; UUIDs are identifiers, not secrets",
      ],
      pitfalls: [
        "encrypting passwords reversibly instead of hashing them",
        "secrets committed to git history, where removal requires rotation not just deletion",
        "Math.random for security tokens",
      ],
    },
    {
      id: "privacy-compliance",
      title: "Privacy and data protection",
      summary:
        "Collect the minimum, protect it, let users export/delete it, and know which laws apply to your users.",
      concepts: [
        "data minimization, purpose limitation, retention periods",
        "consent for tracking/marketing; cookie banners where required",
        "user rights: access/export, correction, deletion (GDPR-style)",
        "PII handling in logs, analytics and backups; anonymization vs pseudonymization",
        "children's data extra protections; payment card data via PCI-compliant providers only",
        "breach response: detect, contain, notify, document",
      ],
      pitfalls: [
        "analytics/events capturing passwords, tokens or full message content",
        "deleting the row but leaving copies in backups/logs forever without a policy",
      ],
    },

  ],
};
