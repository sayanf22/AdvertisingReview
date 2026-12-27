import { expect, test, type Page } from "@playwright/test";
import { Authenticator, fixture, newContext, ownerSignIn, userSignIn, type OwnerFixture, type UserFixture } from "./support/helpers";

/**
 * The owner's insight screens (FEAT-003): Users → Details opens one shop (account, cards, page,
 * traffic, sign-ins, timeline), Live pages links to the same page, and Overview shows the platform's
 * traffic. Shop details are owner only, and nothing scrolls sideways on a 390 px phone.
 */

type ShopFixture = UserFixture & { printedId: string; slug: string };

async function noSideScroll(page: Page, where: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(390);
}

test("shop details from Users and Live pages, and traffic on Overview", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = fixture<OwnerFixture>("owner");
  const shop = fixture<ShopFixture>("shop", "1");
  const { page, context, cspErrors } = await newContext(browser);
  await ownerSignIn(page, owner, new Authenticator(owner.totpSecret));

  // Overview: platform traffic, with the two numbers that need a word labelled.
  const traffic = page.getByRole("region", { name: "Traffic" });
  await expect(traffic.getByRole("heading", { name: "Traffic" })).toBeVisible();
  await expect(traffic.getByText("Counted once per day")).toBeVisible();
  await expect(traffic.getByText("Phone and email taps are approximate")).toBeVisible();
  await traffic.getByRole("radio", { name: "7 days" }).click();
  await expect(traffic.getByRole("radio", { name: "7 days" })).toHaveAttribute("aria-checked", "true");

  // Users → Details.
  await page.goto(`/ar-hq/users?tab=approved&q=${encodeURIComponent(shop.email)}`);
  const row = page.getByRole("listitem").filter({ hasText: shop.email });
  await row.getByRole("link", { name: "Details" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar-hq/users/${shop.id}$`));
  await expect(page.getByRole("heading", { level: 1, name: shop.businessName })).toBeVisible();
  const cards = page.getByRole("region", { name: "Cards" });
  await expect(cards.getByText(shop.printedId)).toBeVisible();
  await expect(cards.getByRole("button", { name: "Download QR" })).toBeVisible();
  await expect(cards.getByRole("button", { name: "More cards for this shop" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Page", exact: true }).getByText("Live", { exact: true })).toBeVisible();
  const shopTraffic = page.getByRole("region", { name: "Traffic" });
  await expect(shopTraffic.getByRole("heading", { name: "Traffic" })).toBeVisible();
  await expect(shopTraffic.getByText("Page views")).toBeVisible();
  await shopTraffic.getByRole("radio", { name: "90 days" }).click();
  await expect(shopTraffic.getByRole("radio", { name: "90 days" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("heading", { name: "Sign-in activity" })).toBeVisible();
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByRole("heading", { name: "Timeline" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Account" }).getByRole("button", { name: "Deactivate account" })).toBeVisible();

  // On a phone nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole("region", { name: "Cards" }).getByText(shop.printedId)).toBeVisible();
  await noSideScroll(page, "shop details");
  await page.setViewportSize({ width: 1280, height: 900 });

  // Live pages → Details opens the same shop.
  await page.goto("/ar-hq/businesses");
  await expect(page.getByText("A shop's page appears here once they publish it. Use this list to check pages work and get visitors.")).toBeVisible();
  await page.getByLabel("Search live pages").fill(shop.email);
  const card = page.getByRole("article").filter({ hasText: shop.email });
  await expect(card).toHaveCount(1);
  await expect(card.getByText(shop.printedId)).toBeVisible();
  await expect(card.getByText("No working buttons")).toBeVisible();
  await card.getByRole("link", { name: "Details" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar-hq/users/${shop.id}$`));
  await expect(page.getByRole("heading", { level: 1, name: shop.businessName })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/ar-hq", "/ar-hq/businesses"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForTimeout(1_000);
    await noSideScroll(page, path);
  }
  expect(cspErrors).toEqual([]);
  await context.close();
});

test("shop details answer 404 to a signed-in user", async ({ browser }) => {
  const user = fixture<UserFixture>("user", "active");
  const { page, context } = await newContext(browser);
  await userSignIn(page, user.email, user.password);
  await expect(page).toHaveURL(/\/dashboard(\/start)?$/);
  const res = await page.goto(`/ar-hq/users/${user.id}`);
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page isn't here." })).toBeVisible();
  expect((await page.request.get(`/api/owner/users/${user.id}`)).status()).toBe(404);
  await context.close();
});
