import { test, expect } from "@playwright/test";

test("Note workspace persists a quick note in real browser IndexedDB", async ({ page }) => {
  const marker = `PR171-browser-e2e-${Date.now()}`;
  await page.goto("http://127.0.0.1:3000/");
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase("a1-notes");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Note database cleanup was blocked."));
    });
  });
  await page.reload();

  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("button", { name: /Note/ }).click();

  const quickCapture = page.getByRole("textbox", { name: "Quick capture" });
  await expect(quickCapture).toBeVisible();
  await quickCapture.fill(marker);
  await quickCapture.press("Enter");
  await expect(page.locator(".note-list")).toContainText(marker);

  await page.reload();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: /Note/ }).click();
  await expect(page.locator(".note-list")).toContainText(marker);

  const stored = await page.evaluate(async (content) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("a1-notes", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction("notes", "readonly").objectStore("notes").getAll();
        request.onsuccess = () => resolve(request.result.some((note) => note.content === content));
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, marker);
  expect(stored).toBe(true);
});
