export function getRateLimitKey(
  headers: Pick<Headers, "get">,
  trustedHeaderName?: string
): string;
