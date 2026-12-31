import { expect, test } from "@playwright/test";
import { fixture, newContext, ownerSignIn, waitForMail, type OwnerFixture } from "./support/helpers";

/**
 * Owner "Forgot password?" through the screens: the console sign-in links to the forgot form, the
 * emailed link opens the console's reset page (token removed from the address bar, no referrer, not
 * cached), the reset signs out every device and doesn't sign in, and signing in again is email + the new
 * password.
 */

const NEW_PASSWORD = "saffron canyon meteor ladder 38";

test("the owner resets a forgotten password by email and signs in with email and password", async ({ browser }) => {
  const owner = fixture<OwnerFixture>("owner");

  // A console signed in before the reset, on another device.
  const before = await newContext(browser);
  await ownerSignIn(before.page, owner);

  const { page, context, cspErrors } = await newContext(browser);
  await page.goto("/ar-hq/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/ar-hq\/forgot-password$/);
  const after = Date.now();
  await page.getByLabel("Email", { exact: true }).fill(owner.email);
  await expect(page.getByRole("button", { name: "Send reset link" })).toBeEnabled();
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

  const mail = await waitForMail(owner.email, "reset_link", { after });
  const link = /https?:\/\/\S+\/ar-hq\/reset-password\?token=[\w%-]+/.exec(mail.text)?.[0];
  expect(link, mail.text).toBeTruthy();
  const res = await page.goto(link!);
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(res?.headers()["cache-control"]).toContain("no-store");
  await expect(page).toHaveURL(/\/ar-hq\/reset-password$/); // the token left the address bar
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByLabel("Type it again").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("heading", { name: "Password changed" })).toBeVisible();
  await waitForMail(owner.email, "owner_password_changed", { after });

  // Resetting didn't sign in, and the device from before is signed out.
  expect((await page.goto("/ar-hq"))?.status()).toBe(404);
  expect((await before.page.goto("/ar-hq"))?.status()).toBe(404);

  // The link works once.
  await page.goto(link!);
  await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible();

  // The old password is refused; the new one opens the console.
  await page.goto("/ar-hq/login");
  await page.getByLabel("Email", { exact: true }).fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  await ownerSignIn(page, { ...owner, password: NEW_PASSWORD });

  expect(cspErrors).toEqual([]);
  await context.close();
  await before.context.close();
});
