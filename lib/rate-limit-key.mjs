import { isIP } from "node:net";

const UNTRUSTED_CLIENT_KEY = "untrusted-client";
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * Resolve a rate-limit key only from a server-configured proxy header.
 * The configured proxy MUST strip any client-supplied value and overwrite it.
 * Without that deployment guarantee, all requests intentionally share a
 * fallback bucket rather than trusting spoofable request headers.
 */
export function getRateLimitKey(headers, trustedHeaderName = process.env.A1_TRUSTED_CLIENT_IP_HEADER) {
  if (typeof trustedHeaderName !== "string") return UNTRUSTED_CLIENT_KEY;

  const headerName = trustedHeaderName.trim().toLowerCase();
  if (!headerName || !HEADER_NAME_PATTERN.test(headerName)) return UNTRUSTED_CLIENT_KEY;

  const value = headers.get(headerName)?.trim();
  if (!value || value.includes(",") || isIP(value) === 0) return UNTRUSTED_CLIENT_KEY;

  return `ip:${value}`;
}
