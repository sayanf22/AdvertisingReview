import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { fixture, newContext, ownerSignIn, userSignIn, type OwnerFixture, type UserFixture } from "./support/helpers";

/**
 * The owner console exists only for an owner session (plan section 7, section 15 "owner console
 * without session / with user session"), and sensitive actions ask for the password again.
 */

const CONSOLE_PAGES = [
  "/ar-hq",
  "/ar-hq/users",
  "/ar-hq/users/00000000-0000-4000-8000-000000000000",
  "/ar-hq/batches",
  "/ar-hq/codes",
  "/ar-hq/businesses",
  "/ar-hq/security",
  "/ar-hq/help",
  "/ar-hq/accounts",
];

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
  await ownerSignIn(page, owner);
  await page.getByRole("link", { name: "Watch the demo" }).click();
  await expect(page).toHaveURL(/\/ar-hq\/help$/);
  const demo = page.getByRole("group", { name: "Step by step demo" });
  const screen = () => demo.locator("img").last();
  await expect(demo.getByText("Step 1 of 29")).toBeVisible();
  await demo.getByRole("button", { name: "Next step" }).click();
  await expect(demo.getByText("Step 2 of 29")).toBeVisible();
  // The screenshot is really there, not a broken image.
  await expect.poll(() => screen().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // The timeline: keys jump between steps, a click lands on that moment.
  const timeline = demo.getByRole("slider", { name: "Demo timeline" });
  await timeline.focus();
  await page.keyboard.press("End");
  await expect(demo.getByText("Step 29 of 29")).toBeVisible();
  await page.keyboard.press("Home");
  await expect(demo.getByText("Step 1 of 29")).toBeVisible();
  const box = (await timeline.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect(demo.getByText(/^Step (1[0-9]) of 29/)).toBeVisible();
  // Every step is listed and can be opened directly.
  await demo.getByRole("button", { name: /Live pages shows every shop page/ }).click();
  await expect(demo.getByText("Step 26 of 29")).toBeVisible();
  await page.getByRole("tab", { name: "Activate a card" }).click();
  await expect(demo.getByText("Step 1 of 16")).toBeVisible();
  await expect.poll(() => screen().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("tab", { name: "Sign in" }).click();
  await expect(demo.getByText("Step 1 of 4")).toBeVisible();
  await page.getByRole("tab", { name: "What the customer sees" }).click();
  await expect(demo.getByText("Step 1 of 18")).toBeVisible();
  // A page's own link opens the guide at its step (Users → "Check the details and tap Approve").
  await page.goto("/ar-hq/users");
  await page.getByRole("link", { name: "Watch how this works" }).click();
  await expect(demo.getByText("Step 11 of 29")).toBeVisible();
  // Sell was removed (FEAT-0): no nav item, and the old address is a 404 for the owner too.
  await expect(page.getByRole("link", { name: "Sell", exact: true })).toHaveCount(0);
  expect((await page.goto("/ar-hq/sell"))?.status()).toBe(404);
  // On a phone each demo opens full screen.
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/ar-hq/help");
  await page.getByRole("button", { name: /Activate a card/ }).click();
  const full = page.getByRole("dialog", { name: "Activate a card" });
  await expect(full.getByText("Step 1 of 16")).toBeVisible();
  await expect(full.getByRole("button", { name: "Next step" })).toBeInViewport();
  await full.getByRole("button", { name: "Close" }).click();
  await expect(full).toBeHidden();
  expect(cspErrors).toEqual([]);
  await context.close();
});

test("sensitive actions ask for the password, and cancelling does nothing", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = fixture<OwnerFixture>("owner");
  const { page, context } = await newContext(browser);
  await ownerSignIn(page, owner);

  await page.getByRole("button", { name: "Generate batch" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Batch name").fill("Step-up check");
  await dialog.getByLabel("How many codes").fill("2");
  // Generating a batch asks for the password. Cancel the prompt: no batch.
  await dialog.getByRole("button", { name: "Generate 2 codes" }).click();
  const prompt = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Cancel" }).click();
  await expect(prompt).toBeHidden();
  await expect(dialog.getByRole("heading", { name: "Generate batch" })).toBeVisible();

  // A wrong password is refused; the right one runs the action.
  await dialog.getByRole("button", { name: "Generate 2 codes" }).click();
  await expect(prompt).toBeVisible();
  await prompt.getByLabel("Password", { exact: true }).fill("not the right password");
  await prompt.getByRole("button", { name: "Confirm" }).click();
  await expect(prompt.getByRole("alert")).not.toBeEmpty();
  await prompt.getByLabel("Password", { exact: true }).fill(owner.password);
  await prompt.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("dialog", { name: "Batch ready" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("dialog", { name: "Batch ready" }).getByRole("link", { name: "Open batch" }).click();

  // The password just entered also covers the export (10 minutes): no second prompt.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export list" }).click();
  const csv = readFileSync(await (await download).path(), "utf8");
  expect(csv.split("\n")[0]).toBe('"Printed ID","QR link","NFC link","Status"');
  await expect(prompt).toBeHidden();

  // Security page: change the password (this device stays signed in), passkeys list, and
  // "Sign out everywhere" ends this session too.
  await page.goto("/ar-hq/security");
  await expect(page.getByRole("heading", { name: "Security" })).toBeVisible();
  await expect(page.getByText("No passkeys yet.")).toBeVisible();
  const changed = "copper willow lantern meadow 58";
  await page.getByLabel("Current password", { exact: true }).fill(owner.password);
  await page.getByLabel("New password", { exact: true }).fill(changed);
  await page.getByLabel("Repeat new password", { exact: true }).fill(changed);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed. Other devices are signed out.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Security" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page).toHaveURL(/\/ar-hq\/login$/);
  expect((await page.goto("/ar-hq"))?.status()).toBe(404);
  await context.close();
});
