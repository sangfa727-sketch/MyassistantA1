import test from "node:test";
import assert from "node:assert/strict";
import { createAccountingJournalCommand } from "../lib/math-foundation/accounting-journal-command.mjs";

const scope = Object.freeze({ tenantId: "tenant-1", bookId: "book-1", actorId: "user-1" });
const key = "idem-key-00000001";

function command(overrides = {}) {
  return {
    idempotencyKey: key,
    type: "journal-posted",
    journalId: "journal-1",
    payload: {},
    ...overrides
  };
}

test("creates immutable tenant/book-scoped command and digest", () => {
  const result = createAccountingJournalCommand({ trustedScope: scope, command: command() });
  assert.equal(result.ok, true);
  assert.deepEqual(result.idempotencyScope, {
    tenantId: "tenant-1", bookId: "book-1", idempotencyKey: key
  });
  assert.match(result.commandDigest, /^[a-f0-9]{64}$/);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.scope), true);
  assert.equal(Object.isFrozen(result.command.payload), true);
});

test("same command has stable digest regardless of object key order", () => {
  const first = createAccountingJournalCommand({
    trustedScope: scope,
    command: command({ type: "journal-created", payload: { entry: { entryId: "journal-1", metadata: { memo: "close", amount: "12.00" } } } })
  });
  const second = createAccountingJournalCommand({
    trustedScope: scope,
    command: command({ type: "journal-created", payload: { entry: { metadata: { amount: "12.00", memo: "close" }, entryId: "journal-1" } } })
  });
  assert.equal(first.commandDigest, second.commandDigest);
});

test("digest is scoped to tenant and book but not audit actor", () => {
  const first = createAccountingJournalCommand({ trustedScope: scope, command: command() });
  const otherActor = createAccountingJournalCommand({
    trustedScope: { ...scope, actorId: "user-2" }, command: command()
  });
  const otherBook = createAccountingJournalCommand({
    trustedScope: { ...scope, bookId: "book-2" }, command: command()
  });
  assert.equal(first.commandDigest, otherActor.commandDigest);
  assert.notEqual(first.commandDigest, otherBook.commandDigest);
});

test("rejects client-supplied scope and unexpected fields", () => {
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: { ...scope, role: "admin" }, command: command()
  }), /Unexpected trustedScope field/);
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ tenantId: "attacker-tenant" })
  }), /Unexpected command field/);
});

test("rejects missing and malformed trusted scope", () => {
  assert.throws(() => createAccountingJournalCommand({ command: command() }), /trustedScope must be a plain object/);
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: { tenantId: "tenant-1", bookId: "book-1" }, command: command()
  }), /Missing trusted scope field: actorId/);
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: { ...scope, tenantId: "../other" }, command: command()
  }), /tenantId must be/);
});

test("rejects malformed idempotency keys and unsupported event types", () => {
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ idempotencyKey: "short" })
  }), /idempotencyKey/);
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ type: "journal-deleted" })
  }), /Unsupported accounting journal command type/);
});

test("validates lifecycle payload shape for create, post, void and reverse", () => {
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ type: "journal-created", payload: { entry: { entryId: "other" } } })
  }), /journalId must match/);
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ payload: { unexpected: true } })
  }), /Post command payload must be empty/);
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ type: "journal-voided", payload: { reason: " " } })
  }), /Void command payload/);
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ type: "journal-reversed", payload: { reversalEntryId: "journal-1" } })
  }), /Reverse command requires/);
});

test("defensively snapshots payload and rejects accessors and sparse values", () => {
  const payload = {};
  Object.defineProperty(payload, "secret", {
    enumerable: true, get() { throw new Error("getter must not execute"); }
  });
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ type: "journal-voided", payload })
  }), /payload/);

  const sparse = [];
  sparse.length = 1;
  assert.throws(() => createAccountingJournalCommand({
    trustedScope: scope, command: command({ type: "journal-voided", payload: { reason: "bad", list: sparse } })
  }), /payload/);
});

test("keeps actor audit scope separate from idempotency digest", () => {
  const result = createAccountingJournalCommand({ trustedScope: scope, command: command() });
  assert.equal(result.scope.actorId, "user-1");
  assert.match(result.policy.authorization, /does not authenticate or authorize/);
  assert.match(result.policy.idempotency, /same key with a different digest is a conflict/);
});
