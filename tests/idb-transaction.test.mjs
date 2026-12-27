import test from "node:test";
import assert from "node:assert/strict";
import { runIdbTransaction } from "../lib/idb-transaction.mjs";

function fakeDb() {
  let transaction;
  const db = {
    transaction(storeNames, mode) {
      transaction = {
        storeNames, mode, error: null, oncomplete: null, onabort: null, onerror: null,
        aborted: false,
        abort() { this.aborted = true; this.onabort?.(); },
        objectStore() { return {}; },
      };
      return transaction;
    },
  };
  return { db, get transaction() { return transaction; } };
}

function fakeRequest(result) {
  return { result, error: null, onsuccess: null, onerror: null, succeed() { this.onsuccess?.(); }, fail(error = new Error("request failed")) { this.error = error; this.onerror?.(); } };
}

test("resolves only after request success and transaction commit", async () => {
  const fake = fakeDb();
  const { db } = fake;
  const request = fakeRequest([{ id: "n1" }]);
  const pending = runIdbTransaction(db, "notes", "readonly", () => request);
  let settled = false;
  pending.then(() => { settled = true; });
  request.succeed();
  await Promise.resolve();
  assert.equal(settled, false, "request success must not be reported as commit");
  fake.transaction.oncomplete?.();
  assert.deepEqual(await pending, [{ id: "n1" }]);
});

test("rejects request errors even before transaction abort", async () => {
  const { db } = fakeDb();
  const request = fakeRequest(undefined);
  const pending = runIdbTransaction(db, "notes", "readonly", () => request);
  request.fail(new Error("denied"));
  await assert.rejects(pending, /denied/);
});

test("rejects transaction abort after request success", async () => {
  const fake = fakeDb();
  const { db } = fake;
  const request = fakeRequest("value");
  const pending = runIdbTransaction(db, "notes", "readwrite", () => request);
  request.succeed();
  fake.transaction.error = new Error("quota abort");
  fake.transaction.onabort?.();
  await assert.rejects(pending, /quota abort/);
});

test("rejects scheduling failures and attempts to abort", async () => {
  const fake = fakeDb();
  const { db } = fake;
  const pending = runIdbTransaction(db, ["notes", "attachments"], "readwrite", () => {
    throw new Error("put failed");
  });
  await assert.rejects(pending, /put failed/);
  assert.equal(fake.transaction.aborted, true);
});

test("executes multi-store request success work before commit", async () => {
  const fake = fakeDb();
  const { db } = fake;
  const request = fakeRequest([{ id: "a1" }]);
  const queued = [];
  const pending = runIdbTransaction(
    db,
    ["attachments", "notes"],
    "readwrite",
    () => request,
    (records) => queued.push(...records.map((item) => item.id)),
  );
  request.succeed();
  assert.deepEqual(queued, ["a1"]);
  fake.transaction.oncomplete?.();
  assert.equal(await pending, request.result);
});
