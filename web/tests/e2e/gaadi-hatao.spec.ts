import { expect, test, type Browser } from "@playwright/test";
import { fixture, freshIp, newContext, userSignIn, waitForMail, type UserFixture } from "./support/helpers";

/**
 * Gaadi Hatao end to end (sec doc 6b): the car owner's details start from the account, the published
 * page shows them with a "Call driver" link to anyone who scans the card, and an alert tap reaches
 * the owner by email (captured to a file by the test stack, never sent). A network that guessed many
 * page addresses still opens the page from a scan; a shared link there asks for the robot check.
 */

const PHONE = "+919876543210";

/** The car owner picks Gaadi Hatao and publishes; the editor starts with the name and number from sign-up. */
async function publishCarPage(browser: Browser) {
  const owner = fixture<UserFixture & { slug: string }>("page-user", PHONE);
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
  // A new page has no number plate until the owner types it.
  await expect(o.page.getByLabel("Number plate")).toHaveValue("");
  await o.page.getByLabel("Number plate").fill("TR 01 AB 1234");
  await o.page.getByRole("button", { name: /^Publish/ }).click();
  await expect(o.page.getByRole("dialog", { name: "You're live." })).toBeVisible();
  return { owner, o };
}

test("a scan shows the car owner's details with Call driver, and an alert is emailed to the owner", async ({ browser }) => {
  test.setTimeout(180_000);
  const { owner, o } = await publishCarPage(browser);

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

test("on a network that guessed 60 page addresses, a scan still opens the page and sends alerts; a shared link asks for the check first", async ({ browser }) => {
  test.setTimeout(180_000);
  const { owner, o } = await publishCarPage(browser);
  const ip = freshIp();

  // A scraper on the same network (shop Wi-Fi, mobile CGNAT) tries 60 addresses that don't exist.
  const scraper = await newContext(browser, ip);
  for (let i = 0; i < 60; i++) {
    expect((await scraper.context.request.get(`/p/no-such-car-${i}-${Date.now().toString(36)}`)).status()).toBe(404);
  }
  // Now the real address gives it only the check, without the owner's details.
  const probe = await (await scraper.context.request.get(`/p/${owner.slug}`)).text();
  expect(probe).toContain("Quick check");
  expect(probe).not.toContain(PHONE);

  // Someone on that network scans the car: the page opens at once and the alert goes out.
  const v = await newContext(browser, ip);
  await v.page.goto(`/q/${owner.publicId}`);
  await expect(v.page).toHaveURL(new RegExp(`/p/${owner.slug}$`));
  await expect(v.page.getByText(PHONE, { exact: true })).toBeVisible();
  await expect(v.page.getByText("Quick check")).toHaveCount(0);
  const after = Date.now();
  await v.page.getByRole("button", { name: /Gaadi ki lights on hain/ }).click();
  await expect(v.page.getByRole("status")).toHaveText(/Owner ko bata diya/);
  await waitForMail(owner.email, "vehicle_alert", { after });

  // A shared link opened on that network shows the robot check, then the page.
  const w = await newContext(browser, ip);
  const first = await w.page.goto(`/p/${owner.slug}`);
  const html = (await first?.text()) ?? "";
  expect(html).toContain("Quick check");
  expect(html).not.toContain(PHONE);
  await expect(w.page.getByText(PHONE, { exact: true })).toBeVisible();
  await expect(w.page.getByRole("link", { name: "Call driver" })).toHaveAttribute("href", `tel:${PHONE}`);

  expect([...o.cspErrors, ...v.cspErrors, ...w.cspErrors]).toEqual([]);
  for (const c of [o, scraper, v, w]) await c.context.close();
});
