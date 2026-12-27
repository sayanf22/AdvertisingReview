import { expect, test, type Page } from "@playwright/test";
import { Authenticator, fixture, newContext, ownerSignIn, readPrintFile, stepUpIfAsked, type OwnerFixture, type UserFixture } from "./support/helpers";

/**
 * The owner's card screens (FEAT-002): download a card's QR, replace a card by picking one from stock
 * (keeping the old one working), switch one card off and on, make more cards for a shop, and the batch
 * page pointing to its steps. Nothing may scroll sideways on a 390 px phone.
 */

type Card = { publicId: string; printedId: string };
type ShopFixture = UserFixture & { printedId: string; slug: string; batchId: string; stock: Card[]; notInStock: Card };

/** /q/{id} without following the redirect: where a scan of this card goes. */
async function scanTarget(page: Page, publicId: string) {
  const res = await page.request.get(`/q/${publicId}`, { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  return new URL(res.headers().location!).pathname;
}

async function noSideScroll(page: Page, where: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(390);
}

test("cards: download the QR, replace from stock, switch off and on, more cards, batch steps", async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = fixture<OwnerFixture>("owner");
  const shop = fixture<ShopFixture>("shop", "2");
  const auth = new Authenticator(owner.totpSecret);
  const { page, context, cspErrors } = await newContext(browser);
  await ownerSignIn(page, owner, auth);
  const pagePath = `/p/${shop.slug}`;

  await page.goto("/ar-hq/codes");
  await page.getByLabel("Search codes").fill(shop.email);
  const activeCards = page.getByRole("region", { name: "Active cards" });
  const notActive = page.getByRole("region", { name: "Not active" });
  const row = activeCards.getByRole("listitem").filter({ hasText: shop.printedId });
  // An active card shows the business, the person, the page type and its own numbers.
  await expect(row.getByText(shop.businessName, { exact: true })).toBeVisible();
  await expect(row.getByText(`${shop.name} · Business`)).toBeVisible();
  await expect(row.getByText("0 scans · 0 visitors · 30 days")).toHaveAttribute("title", "Visitors are counted once per day");

  // Download the QR again, as PNG and as SVG.
  await row.getByRole("button", { name: "Download QR" }).click();
  const sheet = page.getByRole("dialog", { name: "Download QR" });
  await expect(sheet.getByText(shop.printedId)).toBeVisible();
  for (const type of ["PNG", "SVG"]) {
    const download = page.waitForEvent("download");
    await sheet.getByRole("button", { name: type }).click();
    expect((await download).suggestedFilename()).toBe(`${shop.publicId}.${type.toLowerCase()}`);
  }
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();

  // Replace: pick the new card from stock (no ID to type), keep the old card working.
  const [fresh, spare] = shop.stock as [Card, Card];
  await row.getByRole("button", { name: "Replace" }).click();
  const replace = page.getByRole("dialog", { name: "Replace card" });
  await expect(replace.getByRole("button", { name: "Replace card" })).toBeDisabled();
  await replace.getByLabel("New card", { exact: true }).fill(fresh.printedId);
  await replace.getByRole("radio", { name: new RegExp(fresh.printedId) }).check();
  await expect(replace.getByText(`Chosen: ${fresh.printedId}`)).toBeVisible();
  await replace.getByLabel("Reason").fill("Card damaged by water");
  await expect(replace.getByText("The old card is switched off. You can switch it on again later.")).toBeVisible();
  await replace.getByRole("switch", { name: "Keep the old card working" }).click();
  await expect(replace.getByRole("switch", { name: "Keep the old card working" })).toHaveAttribute("aria-checked", "true");
  await expect(replace.getByText(`Both cards open ${shop.businessName}.`)).toBeVisible();
  await replace.getByRole("button", { name: "Replace card" }).click();
  await stepUpIfAsked(page, auth);
  await expect(replace).toBeHidden();
  expect(await scanTarget(page, shop.publicId)).toBe(pagePath);
  expect(await scanTarget(page, fresh.publicId)).toBe(pagePath);
  const freshRow = activeCards.getByRole("listitem").filter({ hasText: fresh.printedId });
  await expect(freshRow).toContainText(shop.businessName);

  // Deactivate switches off this one card; the shop's other card keeps working. Activate brings it back.
  await freshRow.getByRole("button", { name: "Deactivate" }).click();
  await page.getByRole("dialog", { name: "Deactivate this card?" }).getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByRole("dialog", { name: "Deactivate this card?" })).toBeHidden();
  const offRow = notActive.getByRole("listitem").filter({ hasText: fresh.printedId });
  await expect(offRow.getByText("Switched off")).toBeVisible();
  expect(await scanTarget(page, fresh.publicId)).toBe(`/setup/${fresh.publicId}`);
  expect(await scanTarget(page, shop.publicId)).toBe(pagePath);
  await offRow.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("dialog", { name: "Activate this card?" }).getByRole("button", { name: "Activate" }).click();
  await expect(freshRow).toBeVisible();
  expect(await scanTarget(page, fresh.publicId)).toBe(pagePath);

  // More cards → New card × 2: a print file, and two new active cards of the shop.
  await row.getByRole("button", { name: "More cards" }).click();
  const more = page.getByRole("dialog", { name: "More cards for this shop" });
  await more.getByRole("radio", { name: /^New card/ }).click();
  await more.getByLabel("How many new cards").fill("2");
  const zip = page.waitForEvent("download");
  await more.getByRole("button", { name: "Make 2 cards" }).click();
  await stepUpIfAsked(page, auth);
  const file = await zip;
  expect(file.suggestedFilename()).toMatch(/^B-\d+-cards\.zip$/);
  const printed = readPrintFile(await file.path());
  expect(printed.cards).toHaveLength(2);
  await expect(more.getByText(`2 new cards made. They open ${shop.businessName}.`)).toBeVisible();
  await more.getByRole("button", { name: "Done" }).click();
  await expect(more).toBeHidden();
  for (const card of printed.cards) {
    await expect(activeCards.getByRole("listitem").filter({ hasText: card.printedId })).toContainText(shop.businessName);
    expect(await scanTarget(page, card.publicId)).toBe(pagePath);
  }

  // The Codes page sends a card that isn't in stock yet to its batch …
  await page.getByLabel("Search codes").fill(shop.notInStock.printedId);
  await expect(notActive.getByRole("listitem").filter({ hasText: shop.notInStock.printedId }).getByRole("link", { name: "Open batch" })).toBeVisible();
  // … and the batch page points to its own steps instead.
  await page.goto(`/ar-hq/batches/${shop.batchId}`);
  const pending = page.getByRole("region", { name: "Not active" }).getByRole("listitem").filter({ hasText: shop.notInStock.printedId });
  await expect(pending.getByRole("link", { name: "See the steps at the top" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open batch" })).toHaveCount(0);
  await pending.getByRole("link", { name: "See the steps at the top" }).click();
  await expect(page).toHaveURL(/#batch-steps$/);
  await expect(page.getByRole("list", { name: "Batch steps" })).toBeInViewport();

  // A 390 px phone: the list and every dialog fit the width.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ar-hq/codes");
  await page.getByLabel("Search codes").fill(shop.email);
  await expect(row).toBeVisible();
  await noSideScroll(page, "codes");
  await row.getByRole("button", { name: "Download QR" }).click();
  await noSideScroll(page, "download QR");
  await sheet.getByRole("button", { name: "Close" }).click();
  await row.getByRole("button", { name: "Replace" }).click();
  await replace.getByLabel("New card", { exact: true }).fill(spare.printedId);
  await expect(replace.getByRole("radio", { name: new RegExp(spare.printedId) })).toBeVisible();
  await noSideScroll(page, "replace");
  await replace.getByRole("button", { name: "Close" }).click();
  await row.getByRole("button", { name: "More cards" }).click();
  for (const choice of [/^Same card/, /^New card/, /^From stock/]) {
    await more.getByRole("radio", { name: choice }).click();
    await noSideScroll(page, `more cards ${choice.source}`);
  }
  await more.getByRole("button", { name: "Close" }).click();
  expect(cspErrors).toEqual([]);
  await context.close();
});
