import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createChatRequestBody } from "../lib/chat-request.mjs";

test("chat request contains only the message when no session is supplied", () => {
  assert.deepEqual(createChatRequestBody("hello"), { message: "hello" });
});

test("chat request includes only a validated session identifier", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  assert.deepEqual(createChatRequestBody("hello", id), { message: "hello", sessionId: id });
  assert.deepEqual(createChatRequestBody("hello", "not-a-session"), { message: "hello" });
});

test("extra client memory arguments cannot enter the request body", () => {
  const payload = createChatRequestBody("hello", undefined, {
    memory: "attacker-controlled",
    preferences: "untrusted"
  });
  assert.deepEqual(payload, { message: "hello" });
  assert.equal("memory" in payload, false);
  assert.equal("preferences" in payload, false);
});

test("chat route does not read, inject, or persist client or legacy session memory", () => {
  const source = readFileSync(new URL("../app/api/chat/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /body\.memory|activeSession\.memory|updateSessionMemory|storedMemory|clientMemory|memorySummary/);
  assert.match(source, /\{ role: "system", content: SYSTEM_PROMPT \}/);
  const dbSource = readFileSync(new URL("../lib/db.ts", import.meta.url), "utf8");
  assert.doesNotMatch(dbSource, /updateSessionMemory|SELECT id, memory|RETURNING id, memory/);
  assert.doesNotMatch(dbSource, /memory: row\.memory/);
});
