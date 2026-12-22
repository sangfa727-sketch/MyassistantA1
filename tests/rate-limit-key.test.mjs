import test from "node:test";
import assert from "node:assert/strict";
import { getRateLimitKey } from "../lib/rate-limit-key.mjs";

test("does not trust forwarded headers when no trusted proxy header is configured", () => {
  const headers = new Headers({
    "x-forwarded-for": "203.0.113.10",
    "x-real-ip": "203.0.113.11"
  });

  assert.equal(getRateLimitKey(headers, undefined), "untrusted-client");
});

test("uses only the explicitly configured trusted proxy header", () => {
  const headers = new Headers({
    "x-forwarded-for": "198.51.100.99",
    "x-internal-client-ip": "203.0.113.10"
  });

  assert.equal(getRateLimitKey(headers, "x-internal-client-ip"), "ip:203.0.113.10");
});

test("rejects comma-separated forwarded chains rather than guessing a trusted hop", () => {
  const headers = new Headers({
    "x-client-ip": "203.0.113.10, 198.51.100.2"
  });

  assert.equal(getRateLimitKey(headers, "x-client-ip"), "untrusted-client");
});

test("rejects malformed addresses and invalid header names", () => {
  assert.equal(
    getRateLimitKey(new Headers({ "x-client-ip": "not-an-ip" }), "x-client-ip"),
    "untrusted-client"
  );
  assert.equal(
    getRateLimitKey(new Headers({ "x-client-ip": "203.0.113.10" }), "x-client-ip\nforged: value"),
    "untrusted-client"
  );
});

test("normalizes the configured header name", () => {
  const headers = new Headers({ "x-client-ip": "2001:db8::1" });
  assert.equal(getRateLimitKey(headers, " X-CLIENT-IP "), "ip:2001:db8::1");
});
