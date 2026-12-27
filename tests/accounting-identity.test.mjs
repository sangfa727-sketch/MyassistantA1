import test from "node:test";
import assert from "node:assert/strict";
import { resolveAccountingJournalAuthorization } from "../lib/server/accounting-identity.mjs";

const target = Object.freeze({ tenantId: "tenant-1", bookId: "book-1" });
const membership = (overrides = {}) => ({
  userId: "user-1",
  tenantId: "tenant-1",
  bookId: "book-1",
  status: "active",
  permissions: ["create", "post", "void", "reverse"],
  ...overrides
});

test("resolves the principal from the server session and authorizes a scoped action", async () => {
  let membershipQuery;
  const result = await resolveAccountingJournalAuthorization({
    getSessionUserId: async () => "user-1",
    loadMembership: async query => {
      membershipQuery = query;
      return membership();
    },
    target,
    action: "post"
  });

  assert.deepEqual(membershipQuery, { userId: "user-1", tenantId: "tenant-1", bookId: "book-1" });
  assert.equal(Object.isFrozen(membershipQuery), true);
  assert.deepEqual(result.trustedScope, { tenantId: "tenant-1", bookId: "book-1", actorId: "user-1" });
});

test("does not load membership when there is no authenticated session", async () => {
  let membershipLoaded = false;
  await assert.rejects(
    resolveAccountingJournalAuthorization({
      getSessionUserId: async () => null,
      loadMembership: async () => { membershipLoaded = true; return membership(); },
      target,
      action: "create"
    }),
    error => error.code === "ACCOUNTING_AUTHENTICATION_REQUIRED"
  );
  assert.equal(membershipLoaded, false);
});

test("does not trust a client-supplied user ID or membership", async () => {
  let sessionReads = 0;
  await assert.rejects(
    resolveAccountingJournalAuthorization({
      userId: "attacker",
      membership: membership(),
      getSessionUserId: async () => { sessionReads += 1; return "user-1"; },
      loadMembership: async () => membership(),
      target,
      action: "create"
    }),
    error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT"
  );
  assert.equal(sessionReads, 0);
});

test("fails closed when the session provider or membership store is unavailable", async () => {
  await assert.rejects(
    resolveAccountingJournalAuthorization({
      getSessionUserId: async () => { throw new Error("provider unavailable"); },
      loadMembership: async () => membership(),
      target,
      action: "create"
    }),
    error => error.code === "ACCOUNTING_AUTHENTICATION_UNAVAILABLE"
  );
  await assert.rejects(
    resolveAccountingJournalAuthorization({
      getSessionUserId: async () => "user-1",
      loadMembership: async () => { throw new Error("database unavailable"); },
      target,
      action: "create"
    }),
    error => error.code === "ACCOUNTING_MEMBERSHIP_UNAVAILABLE"
  );
});

test("rejects absent, inactive, cross-user and cross-book memberships", async () => {
  const resolve = loadMembership => resolveAccountingJournalAuthorization({
    getSessionUserId: async () => "user-1",
    loadMembership,
    target,
    action: "create"
  });
  await assert.rejects(resolve(async () => null), error => error.code === "ACCOUNTING_MEMBERSHIP_NOT_FOUND");
  await assert.rejects(resolve(async () => membership({ status: "suspended" })), error => error.code === "ACCOUNTING_MEMBERSHIP_INACTIVE");
  await assert.rejects(resolve(async () => membership({ userId: "user-2" })), error => error.code === "ACCOUNTING_MEMBERSHIP_USER_MISMATCH");
  await assert.rejects(resolve(async () => membership({ bookId: "book-2" })), error => error.code === "ACCOUNTING_MEMBERSHIP_SCOPE_MISMATCH");
});

test("validates the request envelope before executing supplied callbacks", async () => {
  let invoked = false;
  const hostile = { target, action: "create" };
  Object.defineProperty(hostile, "getSessionUserId", {
    enumerable: true,
    get() { invoked = true; throw new Error("must not execute"); }
  });
  await assert.rejects(
    resolveAccountingJournalAuthorization(hostile),
    error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT"
  );
  assert.equal(invoked, false);
});

test("rejects malformed targets and unsupported actions before session lookup", async () => {
  let invoked = false;
  const getSessionUserId = async () => { invoked = true; return "user-1"; };
  const loadMembership = async () => membership();
  await assert.rejects(
    resolveAccountingJournalAuthorization({ getSessionUserId, loadMembership, target: { tenantId: "../x", bookId: "book-1" }, action: "create" }),
    error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT"
  );
  await assert.rejects(
    resolveAccountingJournalAuthorization({ getSessionUserId, loadMembership, target, action: "delete" }),
    error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_ACTION"
  );
  assert.equal(invoked, false);
});
