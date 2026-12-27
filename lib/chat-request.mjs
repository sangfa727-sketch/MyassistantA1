const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Build the only client-controlled fields allowed in a chat request.
 * Local preferences and memory are intentionally excluded.
 */
export function createChatRequestBody(message, sessionId) {
  const body = { message };
  if (typeof sessionId === "string" && UUID_PATTERN.test(sessionId)) {
    body.sessionId = sessionId.toLowerCase();
  }
  return body;
}
