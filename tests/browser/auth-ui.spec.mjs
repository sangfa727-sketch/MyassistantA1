import { expect, test } from "@playwright/test";

test("sign-in screen exposes email and password controls", async ({ page }) => {
  await page.goto("http://127.0.0.1:3000/auth/sign-in");
  await expect(page.getByRole("heading", { name: "A1 အကောင့်ဝင်ရန်" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("စကားဝှက်")).toBeVisible();
  await expect(page.getByRole("link", { name: "စကားဝှက်မေ့နေပါသလား?" })).toHaveAttribute("href", "/auth/forgot-password");
});

test("sign-up screen requires a name, email and minimum-length password", async ({ page }) => {
  await page.goto("http://127.0.0.1:3000/auth/sign-up");
  await expect(page.getByLabel("အမည်")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  const password = page.getByLabel("စကားဝှက်");
  await expect(password).toHaveAttribute("minlength", "8");
  await expect(password).toHaveAttribute("required", "");
});

test("forgot-password starts with email only and does not expose a token OTP field", async ({ page }) => {
  await page.goto("http://127.0.0.1:3000/auth/forgot-password");
  await expect(page.getByRole("heading", { name: "စကားဝှက်ပြန်သတ်မှတ်ရန်" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("၆ လုံး Email OTP")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset OTP ပို့မည်" })).toBeVisible();
});

test("token reset screen uses token URL and password confirmation, not an OTP field", async ({ page }) => {
  await page.goto("http://127.0.0.1:3000/auth/reset-password?token=expired-test-token");
  await expect(page.getByRole("heading", { name: "စကားဝှက်အသစ်ထားရန်" })).toBeVisible();
  await expect(page.getByLabel("၆ လုံး Email OTP")).toHaveCount(0);
  const newPassword = page.getByRole("textbox", { name: "စကားဝှက်အသစ်", exact: true });
  await expect(newPassword).toBeVisible();
  await expect(page.getByLabel("စကားဝှက်အသစ် ထပ်ထည့်ပါ")).toBeVisible();
  await newPassword.fill("password-123");
  await page.getByLabel("စကားဝှက်အသစ် ထပ်ထည့်ပါ").fill("different-123");
  await page.getByRole("button", { name: "စကားဝှက်အသစ်သိမ်းမည်" }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText("စကားဝှက်နှစ်ခု မတူညီပါ။");
});

test("legacy root reset token links redirect to the working auth reset form", async ({ page }) => {
  await page.goto("http://127.0.0.1:3000/reset-password/expired-test-token");
  await expect(page).toHaveURL("http://127.0.0.1:3000/auth/reset-password?token=expired-test-token");
  await expect(page.getByRole("heading", { name: "စကားဝှက်အသစ်ထားရန်" })).toBeVisible();
});

test("nested auth reset token links do not return 404", async ({ page }) => {
  await page.goto("http://127.0.0.1:3000/auth/reset-password/expired-test-token");
  await expect(page).toHaveURL("http://127.0.0.1:3000/auth/reset-password?token=expired-test-token");
  await expect(page.getByRole("textbox", { name: "စကားဝှက်အသစ်", exact: true })).toBeVisible();
});
