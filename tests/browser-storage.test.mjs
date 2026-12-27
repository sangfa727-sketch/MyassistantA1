import test from "node:test";
import assert from "node:assert/strict";
import { readBrowserValue, writeBrowserValue, removeBrowserValue } from "../lib/browser-storage.mjs";

function withWindow(storage, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: storage } });
  try { run(); } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else delete globalThis.window;
  }
}

test("reads, writes and removes browser-local string values", () => {
  const values = new Map();
  const storage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
  withWindow(storage, () => {
    assert.equal(readBrowserValue("theme"), null);
    assert.equal(writeBrowserValue("theme", "dark"), true);
    assert.equal(readBrowserValue("theme"), "dark");
    assert.equal(removeBrowserValue("theme"), true);
    assert.equal(readBrowserValue("theme"), null);
  });
});

test("returns safe failure values when storage access is blocked or throws", () => {
  withWindow({
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("quota"); },
    removeItem() { throw new Error("blocked"); }
  }, () => {
    assert.equal(readBrowserValue("x"), null);
    assert.equal(writeBrowserValue("x", "y"), false);
    assert.equal(removeBrowserValue("x"), false);
  });
});

test("handles unavailable browser storage and invalid arguments", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    delete globalThis.window;
    assert.equal(readBrowserValue("x"), null);
    assert.equal(writeBrowserValue("x", "y"), false);
    assert.equal(removeBrowserValue("x"), false);
    withWindow({}, () => {
      assert.equal(writeBrowserValue("x", 1), false);
      assert.equal(removeBrowserValue(null), false);
    });
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else delete globalThis.window;
  }
});

test("handles a throwing localStorage getter", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    get() { throw new Error("security error"); }
  });
  try {
    assert.equal(readBrowserValue("x"), null);
    assert.equal(writeBrowserValue("x", "y"), false);
    assert.equal(removeBrowserValue("x"), false);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else delete globalThis.window;
  }
});
