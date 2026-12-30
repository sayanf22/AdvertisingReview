import { expect, test, type Page } from "@playwright/test";
import { Authenticator, fixture, newContext, ownerSignIn, stepUpIfAsked, userSignIn, type OwnerFixture, type UserFixture } from "./support/helpers";

/**
 * Legal pages and data rights (FEAT-004, paid service): the footer of the public site and the sign-in
 * screens link to the Terms of Use, the Privacy Notice (with its cookie list), Pricing, Cancellation and
 * refunds and Contact us (Shipping only when cards are delivered); card sign-up can't be sent without
 * consent; a shop asks for deletion on its Account page and the owner erases it from the shop's details.
 */

type ShopFixture = UserFixture & { slug: string; stock: { publicId: string; printedId: string }[] };
const CONSENT = "I have read the Privacy Notice and agree to the Terms of Use.";

async function noSideScroll(page: Page, where: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(390);
}

test("footer links on the site and the sign-in pages open the legal pages", async ({ browser }) => {
  const { page, cspErrors } = await newContext(browser);
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  await footer.getByRole("link", { name: "Privacy Notice" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { level: 1, name: "Privacy Notice" })).toBeVisible();
  await expect(page.getByRole("contentinfo").getByText("Built by")).toBeVisible();

  await page.getByRole("contentinfo").getByRole("link", { name: "Terms of Use" }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("heading", { level: 1, name: "Terms of Use" })).toBeVisible();

  await page.getByRole("contentinfo").getByRole("link", { name: "Cookies" }).click();
  await expect(page).toHaveURL(/\/privacy#cookies$/);
  await expect(page.getByRole("heading", { name: "Cookies" })).toBeVisible();
  await expect(page.getByText("__Secure-dtt.session_token")).toBeVisible();

  // The paid-service pages, next to Terms and Privacy. Shipping isn't linked (or served) while cards aren't delivered.
  for (const [name, path, heading] of [
    ["Pricing", "/pricing", "Pricing"],
    ["Cancellation and refunds", "/refunds", "Cancellation and refunds"],
    ["Contact us", "/contact", "Contact us"],
  ] as const) {
    await page.getByRole("contentinfo").getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Shipping and delivery" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "consumerhelpline.gov.in" })).toHaveAttribute("target", "_blank");
  expect((await page.request.get("/shipping")).status()).toBe(404);

  for (const path of ["/login", "/ar-hq/login"]) {
    await page.goto(path);
    await expect(page.getByText("WhyCreatives")).toBeVisible();
    await expect(page.getByRole("link", { name: "Shipping", exact: true })).toHaveCount(0);
    for (const [name, target] of [
      ["Terms", "/terms"],
      ["Privacy", "/privacy"],
      ["Pricing", "/pricing"],
      ["Refunds", "/refunds"],
      ["Contact", "/contact"],
    ] as const) {
      await page.goto(path);
      await page.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${target}$`));
    }
  }

  // Readable on a phone, also with a larger font: nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/privacy", "/terms", "/pricing", "/refunds", "/contact", "/login", "/ar-hq/login"]) {
    await page.goto(path);
    await noSideScroll(page, path);
    await page.evaluate(() => (document.documentElement.style.fontSize = "20px"));
    await noSideScroll(page, `${path} at 20 px`);
  }
  expect(cspErrors).toEqual([]);
});

test("card sign-up needs the consent box, and the notice links open in a new tab", async ({ browser }) => {
  const shop = fixture<ShopFixture>("shop", "1");
  const { page } = await newContext(browser);
  await page.goto(`/q/${shop.stock[0]!.publicId}`);
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  const notice = page.getByRole("region", { name: "What we collect and why" });
  await expect(notice.getByText("Gaadi Hatao", { exact: false })).toBeVisible();
  await expect(notice.getByRole("link", { name: "Privacy Notice" })).toHaveAttribute("target", "_blank");
  await expect(notice.getByRole("link", { name: "Terms of Use" })).toHaveAttribute("target", "_blank");

  await page.getByLabel("Email", { exact: true }).fill(`consent-${Date.now()}@example.test`);
  await page.getByLabel("Password", { exact: true }).fill("harbour violet sparrow candle 77");
  await page.getByLabel("Type the password again").fill("harbour violet sparrow candle 77");
  await page.getByLabel("Your name").fill("Ravi Kumar");
  await page.getByLabel("Mobile number").fill("98765 43210");
  const box = page.getByLabel(CONSENT);
  await expect(box).not.toBeChecked();
  const send = page.getByRole("button", { name: "Send for approval" });
  await expect(send).toBeDisabled();
  await box.check();
  await expect(send).toBeEnabled();
  await box.uncheck();
  await expect(send).toBeDisabled();
});

test("a shop asks for deletion, the owner erases it, and its card stops opening the page", async ({ browser }) => {
  test.setTimeout(180_000);
  const shop = fixture<ShopFixture>("shop", "1");
  const owner = fixture<OwnerFixture>("owner");

  const user = await newContext(browser);
  await userSignIn(user.page, shop.email, shop.password);
  await expect(user.page).toHaveURL(/\/dashboard/);
  await user.page.goto("/dashboard/account");
  const section = user.page.getByRole("region", { name: "Delete my account" });
  await section.getByRole("button", { name: "Delete my account" }).click();
  await section.getByRole("button", { name: "Yes, delete my account" }).click();
  await expect(section.getByText("Deletion requested on", { exact: false })).toBeVisible();
  await user.page.reload();
  await expect(user.page.getByRole("region", { name: "Delete my account" }).getByText("Deletion requested on", { exact: false })).toBeVisible();

  const auth = new Authenticator(owner.totpSecret);
  const { page } = await newContext(browser);
  await ownerSignIn(page, owner, auth);
  await page.goto(`/ar-hq/users/${shop.id}`);
  await expect(page.getByText("Deletion requested on", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Erase account and data" }).click();
  const dialog = page.getByRole("dialog", { name: "Erase this account and its data?" });
  const erase = dialog.getByRole("button", { name: "Erase account and data" });
  await expect(erase).toBeDisabled();
  await dialog.getByLabel("Type ERASE to confirm").fill("ERASE");
  await erase.click();
  await stepUpIfAsked(page, auth);
  await expect(page.getByText("Erased on", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Erased account" })).toBeVisible();

  const scan = await page.request.get(`/q/${shop.publicId}`, { maxRedirects: 0 });
  expect(scan.status()).toBe(302);
  expect(scan.headers().location).toMatch(new RegExp(`/setup/${shop.publicId}$`));
  expect((await page.request.get(`/p/${shop.slug}`)).status()).toBe(404);
});
