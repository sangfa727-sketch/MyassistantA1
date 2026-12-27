export function createChatRequestBody(
  message: string,
  sessionId?: string
): { message: string; sessionId?: string };
