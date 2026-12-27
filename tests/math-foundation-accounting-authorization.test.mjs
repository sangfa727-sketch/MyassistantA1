import test from "node:test";
import assert from "node:assert/strict";
import { authorizeAccountingJournalAction } from "../lib/math-foundation/accounting-authorization.mjs";

const principal = Object.freeze({ userId: "user-1", authenticated: true });
const target = Object.freeze({ tenantId: "tenant-1", bookId: "book-1" });
const membership = (overrides = {}) => ({
  userId: "user-1",
  tenantId: "tenant-1",
  bookId: "book-1",
  status: "active",
  permissions: ["create", "post", "void", "reverse"],
  ...overrides
});

test("derives trusted scope only after authorization for every lifecycle action", () => {
  for (const action of ["create", "post", "void", "reverse"]) {
    const result = authorizeAccountingJournalAction({ principal, target, membership: membership(), action });
    assert.equal(result.ok, true);
    assert.equal(result.action, action);
    assert.deepEqual(result.trustedScope, { tenantId: "tenant-1", bookId: "book-1", actorId: "user-1" });
    assert.equal(Object.isFrozen(result), true);
    assert.equal(Object.isFrozen(result.trustedScope), true);
  }
});

test("fails closed when principal is absent or unauthenticated", () => {
  assert.throws(() => authorizeAccountingJournalAction({ target, membership: membership(), action: "create" }),
    error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");
  assert.throws(() => authorizeAccountingJournalAction({
    principal: { userId: "user-1", authenticated: false }, target, membership: membership(), action: "create"
  }), error => error.code === "ACCOUNTING_AUTHENTICATION_REQUIRED");
});

test("rejects membership belonging to another user", () => {
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership({ userId: "user-2" }), action: "create"
  }), error => error.code === "ACCOUNTING_MEMBERSHIP_USER_MISMATCH");
});

test("rejects cross-tenant and cross-book membership", () => {
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership({ tenantId: "tenant-2" }), action: "create"
  }), error => error.code === "ACCOUNTING_MEMBERSHIP_SCOPE_MISMATCH");
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership({ bookId: "book-2" }), action: "create"
  }), error => error.code === "ACCOUNTING_MEMBERSHIP_SCOPE_MISMATCH");
});

test("rejects inactive membership and missing action permission", () => {
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership({ status: "suspended" }), action: "create"
  }), error => error.code === "ACCOUNTING_MEMBERSHIP_INACTIVE");
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership({ permissions: ["create"] }), action: "post"
  }), error => error.code === "ACCOUNTING_PERMISSION_DENIED");
});

test("rejects unknown actions, role-like fields and malformed identifiers", () => {
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership(), action: "delete"
  }), error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_ACTION");
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership({ role: "admin" }), action: "create"
  }), error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target: { tenantId: "../tenant", bookId: "book-1" }, membership: membership(), action: "create"
  }), error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");
});

test("rejects hostile accessors without executing them", () => {
  let invoked = false;
  const hostilePrincipal = { userId: "user-1" };
  Object.defineProperty(hostilePrincipal, "authenticated", {
    enumerable: true, get() { invoked = true; throw new Error("must not execute"); }
  });
  assert.throws(() => authorizeAccountingJournalAction({
    principal: hostilePrincipal, target, membership: membership(), action: "create"
  }), error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");
  assert.equal(invoked, false);
});

test("rejects symbol, non-enumerable and malformed permission arrays", () => {
  const withSymbol = membership();
  withSymbol[Symbol("role")] = "admin";
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: withSymbol, action: "create"
  }), error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");

  const hidden = membership();
  Object.defineProperty(hidden, "extra", { value: true });
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: hidden, action: "create"
  }), error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");

  const sparse = ["create"];
  sparse.length = 2;
  assert.throws(() => authorizeAccountingJournalAction({
    principal, target, membership: membership({ permissions: sparse }), action: "create"
  }), error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");
});

test("rejects hostile authorization envelope accessors without executing them", () => {
  let invoked = false;
  const hostileRequest = { target, membership: membership(), action: "create" };
  Object.defineProperty(hostileRequest, "principal", {
    enumerable: true, get() { invoked = true; throw new Error("must not execute"); }
  });
  assert.throws(() => authorizeAccountingJournalAction(hostileRequest),
    error => error.code === "INVALID_ACCOUNTING_AUTHORIZATION_INPUT");
  assert.equal(invoked, false);
});
