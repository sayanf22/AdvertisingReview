import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { Authenticator, fixture, newContext, ownerSignIn, userSignIn, type OwnerFixture, type UserFixture } from "./support/helpers";

/**
 * The owner console exists only for an owner session (plan section 7, section 15 "owner console
 * without session / with user session"), and sensitive actions ask for a fresh authenticator code.
 */

const CONSOLE_PAGES = ["/ar-hq", "/ar-hq/users", "/ar-hq/batches", "/ar-hq/codes", "/ar-hq/sell", "/ar-hq/security", "/ar-hq/help"];

test("the console answers 404 without a session", async ({ browser }) => {
  const { page, context } = await newContext(browser);
  for (const path of CONSOLE_PAGES) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { name: "This page isn't here." })).toBeVisible();
    await expect(page.getByText("Owner console")).toHaveCount(0);
  }
  expect((await page.request.get("/api/owner/me")).status()).toBe(404);
  await context.close();
});

test("the console answers 404 to a signed-in user", async ({ browser }) => {
  const user = fixture<UserFixture>("user", "active");
  const { page, context } = await newContext(browser);
  await userSignIn(page, user.email, user.password);
  await expect(page).toHaveURL(/\/dashboard(\/start)?$/);
  for (const path of CONSOLE_PAGES) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { name: "This page isn't here." })).toBeVisible();
  }
  expect((await page.request.get("/api/owner/me")).status()).toBe(404);
  expect((await page.request.get("/api/owner/users")).status()).toBe(404);
  await context.close();
});

test("the owner can watch the guides step by step", async ({ browser }) => {
  const owner = fixture<OwnerFixture>("owner");
  const { page, context, cspErrors } = await newContext(browser);
  await ownerSignIn(page, owner, new Authenticator(owner.totpSecret));
  await page.getByRole("link", { name: "Watch the demo" }).click();
  await expect(page).toHaveURL(/\/ar-hq\/help$/);
  const demo = page.getByRole("group", { name: "Step by step demo" });
  await expect(demo.getByText("Step 1 of 15")).toBeVisible();
  await demo.getByRole("button", { name: "Next step" }).click();
  await expect(demo.getByText("Step 2 of 15")).toBeVisible();
  // The screenshot is really there, not a broken image.
  await expect.poll(() => demo.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("tab", { name: "Activate a card" }).click();
  await expect(demo.getByText("Step 1 of 11")).toBeVisible();
  await expect.poll(() => demo.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("tab", { name: "What the customer sees" }).click();
  await expect(demo.getByText("Step 1 of 12")).toBeVisible();
  // A page's own link opens the guide at its step.
  await page.goto("/ar-hq/sell");
  await page.getByRole("link", { name: "Watch how this works" }).click();
  await expect(demo.getByText("Step 6 of 15")).toBeVisible();
  // On a phone each demo opens full screen.
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/ar-hq/help");
  await page.getByRole("button", { name: /Activate a card/ }).click();
  const full = page.getByRole("dialog", { name: "Activate a card" });
  await expect(full.getByText("Step 1 of 11")).toBeVisible();
  await expect(full.getByRole("button", { name: "Next step" })).toBeInViewport();
  await full.getByRole("button", { name: "Close" }).click();
  await expect(full).toBeHidden();
  expect(cspErrors).toEqual([]);
  await context.close();
});

test("sensitive actions ask for the authenticator code, and cancelling does nothing", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = fixture<OwnerFixture>("owner");
  const auth = new Authenticator(owner.totpSecret);
  const { page, context } = await newContext(browser);
  await ownerSignIn(page, owner, auth);

  await page.getByRole("button", { name: "Generate batch" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Batch name").fill("Step-up check");
  await dialog.getByLabel("How many codes").fill("2");
  await dialog.getByRole("button", { name: "Generate 2 codes" }).click();
  await expect(dialog.getByRole("heading", { name: "Batch ready" })).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole("link", { name: "Open batch" }).click();

  // Cancel the prompt: no file.
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.getByRole("button", { name: "Export list" }).click();
  const prompt = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Cancel" }).click();
  await expect(prompt).toBeHidden();
  expect(downloads).toBe(0);

  // A wrong code is refused; the right one runs the action.
  await page.getByRole("button", { name: "Export list" }).click();
  await expect(prompt).toBeVisible();
  await page.getByLabel("Authenticator code digit 1").fill("000000");
  await prompt.getByRole("button", { name: "Confirm" }).click();
  await expect(prompt.getByRole("alert")).not.toBeEmpty();
  const download = page.waitForEvent("download");
  await page.getByLabel("Authenticator code digit 1").fill(await auth.next());
  await prompt.getByRole("button", { name: "Confirm" }).click();
  const csv = readFileSync(await (await download).path(), "utf8");
  expect(csv.split("\n")[0]).toBe('"Printed ID","QR link","NFC link","Status"');

  // Security page: passkeys list, and "Sign out everywhere" ends this owner session too.
  await page.goto("/ar-hq/security");
  await expect(page.getByRole("heading", { name: "Security" })).toBeVisible();
  await expect(page.getByText("No passkeys yet.")).toBeVisible();
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page).toHaveURL(/\/ar-hq\/login$/);
  expect((await page.goto("/ar-hq"))?.status()).toBe(404);
  await context.close();
});
