import { expect, test } from "@playwright/test";
import { fillCode, fixture, newContext, ownerSignIn, stepUpIfAsked, uniqueEmail, waitForMail, type OwnerFixture } from "./support/helpers";

/**
 * Console accounts through the screens (console accounts D4-D7): the superadmin signs in with email and
 * password (no code screen), adds an admin (password step-up), the admin sets a password from the emailed
 * link (token removed from the address bar, no referrer) and signs in without an Accounts page, and the
 * superadmin makes the admin a superadmin with the code emailed to the superadmin.
 */

const ADMIN_PASSWORD = "walnut ferry quartz meadow 64";

test.afterAll(() => {
  fixture("console-caps", "1000", "1000");
});

test("a superadmin adds an admin by invite and promotes them with the emailed code", async ({ browser }) => {
  const superadmin = fixture<OwnerFixture>("owner");
  fixture("free-seats", superadmin.id);
  fixture("console-caps", "2", "2");
  const adminEmail = uniqueEmail("console-admin");

  const sup = await newContext(browser);
  await ownerSignIn(sup.page, superadmin);
  await sup.page.getByRole("navigation", { name: "Owner" }).getByRole("link", { name: "Accounts" }).click();
  await expect(sup.page).toHaveURL(/\/ar-hq\/accounts$/);
  await expect(sup.page.getByRole("heading", { name: "Accounts" })).toBeVisible();
  await expect(sup.page.getByText("Admins: 0 of 2 · Superadmins: 1 of 2")).toBeVisible();

  // Add admin: the password step-up opens first.
  const addAdmin = sup.page.locator("section").filter({ has: sup.page.getByRole("heading", { name: "Add admin", exact: true }) });
  await addAdmin.getByLabel("Name", { exact: true }).fill("Priya Admin");
  await addAdmin.getByLabel("Email", { exact: true }).fill(adminEmail);
  const invited = Date.now();
  await addAdmin.getByRole("button", { name: "Send invite" }).click();
  expect(await stepUpIfAsked(sup.page, superadmin.password)).toBe(true);
  await expect(sup.page.getByText("Invite sent. The link works for 24 hours.")).toBeVisible();
  const row = sup.page.locator(`li[data-account="${adminEmail}"]`);
  await expect(row.getByText("Invited", { exact: true })).toBeVisible();
  await expect(sup.page.getByText("Admins: 1 of 2 · Superadmins: 1 of 2")).toBeVisible();

  // The admin opens the link in their own browser and sets a password.
  const mail = await waitForMail(adminEmail, "console_invite", { after: invited });
  const link = /https?:\/\/\S+\/ar-hq\/accept-invite\?token=[\w%-]+/.exec(mail.text)?.[0];
  expect(link, mail.text).toBeTruthy();
  const adm = await newContext(browser);
  const res = await adm.page.goto(link!);
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(res?.headers()["cache-control"]).toContain("no-store");
  await expect(adm.page.getByRole("heading", { name: "Set your password" })).toBeVisible();
  await expect(adm.page).toHaveURL(/\/ar-hq\/accept-invite$/); // the token left the address bar
  await expect(adm.page.getByText(adminEmail)).toBeVisible();
  await adm.page.getByLabel("New password", { exact: true }).fill(ADMIN_PASSWORD);
  await adm.page.getByLabel("Repeat new password", { exact: true }).fill(ADMIN_PASSWORD);
  await adm.page.getByRole("button", { name: "Set password" }).click();
  await expect(adm.page.getByText("Done. Sign in with your email and new password.")).toBeVisible();
  // Setting the password didn't sign in.
  expect((await adm.page.goto("/ar-hq"))?.status()).toBe(404);

  // The admin signs in with email + password and has no Accounts page.
  await ownerSignIn(adm.page, { id: "", email: adminEmail, password: ADMIN_PASSWORD });
  await expect(adm.page.getByRole("navigation", { name: "Owner" }).getByRole("link", { name: "Users" })).toBeVisible();
  await expect(adm.page.getByRole("link", { name: "Accounts" })).toHaveCount(0);
  expect((await adm.page.goto("/ar-hq/accounts"))?.status()).toBe(404);

  // The superadmin makes the admin a superadmin with the code emailed to the superadmin.
  await sup.page.reload();
  await expect(row.getByText("Active", { exact: true })).toBeVisible();
  const asked = Date.now();
  await row.getByRole("button", { name: "Make superadmin" }).click();
  const dialog = sup.page.getByRole("dialog", { name: "Enter the code we emailed you" });
  await expect(dialog).toBeVisible();
  const otp = await waitForMail(superadmin.email, "console_otp", { after: asked });
  const code = /enter this code: (\d{6})/.exec(otp.text)?.[1];
  expect(code, otp.text).toBeTruthy();
  await fillCode(sup.page, "Email code", code!);
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog).toBeHidden();
  await expect(sup.page.getByText("Done. The account is now a superadmin.")).toBeVisible();
  await expect(row.getByText("Superadmin", { exact: true })).toBeVisible();
  await expect(sup.page.getByText("Admins: 0 of 2 · Superadmins: 2 of 2")).toBeVisible();

  expect(sup.cspErrors).toEqual([]);
  expect(adm.cspErrors).toEqual([]);
  await sup.context.close();
  await adm.context.close();
});
