import { expect, test } from "@playwright/test";
import { fixture, newContext, userSignIn, waitForMail, type UserFixture } from "./support/helpers";

/**
 * Gaadi Hatao end to end (sec doc 6b): the car owner's details start from the account, the published
 * page shows them with a "Call driver" link to anyone who scans the card, and an alert tap reaches
 * the owner by email (captured to a file by the test stack, never sent).
 */

const PHONE = "+919876543210";

test("a scan shows the car owner's details with Call driver, and an alert is emailed to the owner", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = fixture<UserFixture & { slug: string }>("page-user", PHONE);

  // The car owner picks Gaadi Hatao; the editor starts with the name and number from sign-up.
  const o = await newContext(browser);
  await userSignIn(o.page, owner.email, owner.password);
  await expect(o.page).toHaveURL(/\/dashboard\/start$/);
  await o.page.getByRole("button", { name: "Gaadi Hatao", exact: true }).click();
  await o.page.getByRole("button", { name: "Next" }).click();
  await o.page.getByRole("button", { name: "Start editing" }).click();
  await expect(o.page).toHaveURL(/\/dashboard\/editor$/);
  await o.page.getByRole("button", { name: /^Header/ }).click();
  await expect(o.page.getByLabel("Owner name", { exact: true })).toHaveValue(owner.name);
  await expect(o.page.getByLabel("Phone", { exact: true })).toHaveValue(PHONE);
  await o.page.getByRole("button", { name: /^Publish/ }).click();
  await expect(o.page.getByRole("dialog", { name: "You're live." })).toBeVisible();

  // Another phone scans the card on the car.
  const v = await newContext(browser);
  await v.page.goto(`/q/${owner.publicId}`);
  await expect(v.page).toHaveURL(new RegExp(`/p/${owner.slug}$`));
  await expect(v.page.getByText(owner.name, { exact: true })).toBeVisible();
  await expect(v.page.getByText(PHONE, { exact: true })).toBeVisible();
  await expect(v.page.getByRole("link", { name: "Call driver" })).toHaveAttribute("href", `tel:${PHONE}`);
  await expect(v.page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");

  const after = Date.now();
  await v.page.getByRole("button", { name: /Gaadi ki lights on hain/ }).click();
  await expect(v.page.getByRole("status")).toHaveText(/Owner ko bata diya/);
  const mail = await waitForMail(owner.email, "vehicle_alert", { after });
  expect(mail.subject).toBe("Gaadi Hatao alert for TR 01 AB 1234");
  expect(mail.text).toContain('"Gaadi ki lights on hain"');
  // The visitor's page never had the owner's sign-in email.
  expect(await v.page.content()).not.toContain(owner.email);

  expect([...o.cspErrors, ...v.cspErrors]).toEqual([]);
  await o.context.close();
  await v.context.close();
});
