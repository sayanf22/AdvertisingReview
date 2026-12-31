import { expect, test, type Page } from "@playwright/test";
import { fixture, newContext, userSignIn, type UserFixture } from "./support/helpers";

/**
 * Star rating block on Business and QR Menu pages: the shop switches it on in the editor with its Google
 * review link; a visitor's 4-5 stars are recorded on tap and open that link (stubbed here, no network);
 * 1-3 stars leave a private note and never see Google (user clarification); the shop reads both in
 * Reviews. Also: the drawn emoji is static under reduced motion, and 390 px screenshots of one Business
 * and one Menu template.
 */
const GOOGLE_URL = "https://g.page/r/CdttE2E/review";
const NOTE = "The tea was cold today.";
const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
type RatedPage = UserFixture & { slug: string };

/** The rating block's HTML, which in the 1-3 star path must never mention Google. */
const blockHtml = (page: Page) => page.locator("[data-rating]").evaluate((el) => el.innerHTML);

test("the shop switches on Star rating; 5 stars open its Google link, 2 stars leave a private note, and the shop reads both", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = fixture<RatedPage>("page-user", "+919876543210");
  const o = await newContext(browser);
  await userSignIn(o.page, owner.email, owner.password);
  await expect(o.page).toHaveURL(/\/dashboard\/start$/);
  await o.page.getByRole("button", { name: "Business", exact: true }).click();
  await o.page.getByRole("button", { name: "Next" }).click();
  await o.page.getByRole("button", { name: "Start editing" }).click();
  await expect(o.page).toHaveURL(/\/dashboard\/editor$/);

  await o.page.getByRole("button", { name: /^Star rating/ }).click();
  await o.page.getByText("Show star rating on my page").click();
  await expect(o.page.getByLabel("Show star rating on my page")).toBeChecked();
  await expect(o.page.getByText(/doesn't allow sending only happy customers to Google \(review gating\)/)).toBeVisible();
  const link = o.page.getByLabel("Google review link");
  await link.fill("https://evil.example/r");
  await expect(o.page.getByRole("alert").filter({ hasText: "Use your Google review link" })).toBeVisible();
  await link.fill(GOOGLE_URL);
  await expect(o.page.getByRole("alert").filter({ hasText: "Use your Google review link" })).toHaveCount(0);
  await o.page.getByRole("button", { name: /^Publish/ }).click();
  await expect(o.page.getByRole("dialog", { name: "You're live." })).toBeVisible();

  // Visitor A scans the card and taps 5 stars: recorded, then off to the shop's Google review page.
  const a = await newContext(browser);
  await a.context.route("https://g.page/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Google review stub</title><p>stub</p>" }),
  );
  await a.page.goto(`/q/${owner.publicId}`);
  await expect(a.page).toHaveURL(new RegExp(`/p/${owner.slug}$`));
  await expect(a.page.getByRole("heading", { name: "How was your visit?" })).toBeVisible();
  // The link is only in the API answer, never in the page's HTML.
  expect(await a.page.content()).not.toContain("g.page");
  await a.page.getByRole("button", { name: "5 stars" }).click();
  await a.page.waitForURL(GOOGLE_URL);

  // Visitor B taps 2 stars: the note form, then the drawn emoji. No Google link, button or mention.
  const b = await newContext(browser);
  await b.page.goto(`/q/${owner.publicId}`);
  await expect(b.page).toHaveURL(new RegExp(`/p/${owner.slug}$`));
  await b.page.getByRole("button", { name: "2 stars" }).click();
  await expect(b.page.getByLabel("What could have been better?")).toBeVisible();
  expect(await blockHtml(b.page)).not.toMatch(/google/i);
  await b.page.getByLabel("What could have been better?").fill(NOTE);
  await expect(b.page.getByRole("button", { name: "Submit" })).toBeEnabled();
  await b.page.getByRole("button", { name: "Submit" }).click();
  await expect(b.page.getByText("Thank you for telling us")).toBeVisible();
  await expect(b.page.locator('[data-rating] svg[data-emoji="warm"]')).toBeVisible();
  expect(await blockHtml(b.page)).not.toMatch(/google/i);
  await expect(b.page.locator('a[href*="g.page"]')).toHaveCount(0);

  // The shop sees both ratings and the note, dated today.
  await o.page.goto("/dashboard/reviews");
  await expect(o.page.getByRole("heading", { name: "Reviews", exact: true })).toBeVisible();
  await expect(o.page.locator("[data-average]")).toHaveText("3.5");
  await expect(o.page.locator("[data-total]")).toHaveText("2 ratings");
  const item = o.page.getByRole("listitem").filter({ hasText: NOTE });
  await expect(item).toBeVisible();
  await expect(item.locator("time")).toHaveText(day.format(new Date()));
  await expect(item.getByRole("img", { name: "2 stars" })).toBeVisible();

  expect([...o.cspErrors, ...a.cspErrors, ...b.cspErrors]).toEqual([]);
  for (const c of [o, a, b]) await c.context.close();
});

test("with reduced motion the drawn emoji is shown fully drawn, without animation", async ({ browser }) => {
  const shop = fixture<RatedPage>("rated-page", "b-classic");
  const v = await newContext(browser, undefined, { reducedMotion: "reduce" });
  await v.page.goto(`/p/${shop.slug}`);
  await v.page.getByRole("button", { name: "1 star", exact: true }).click();
  await expect(v.page.getByRole("button", { name: "Submit" })).toBeEnabled();
  await v.page.getByRole("button", { name: "Submit" }).click();
  const emoji = v.page.locator('[data-rating] svg[data-emoji="warm"]');
  await expect(emoji).toBeVisible();
  const paths = await emoji.locator("path").evaluateAll((els) =>
    els.map((el) => {
      const s = getComputedStyle(el);
      return { animation: s.animationName, offset: parseFloat(s.strokeDashoffset) };
    }),
  );
  expect(paths.length).toBeGreaterThan(3);
  for (const p of paths) expect(p).toEqual({ animation: "none", offset: 0 });
  expect(v.cspErrors).toEqual([]);
  await v.context.close();
});

for (const presetId of ["b-glow", "m-classic"]) {
  test(`390 px screenshots of the rating block on ${presetId}: accent stars and no layout shift`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const shop = fixture<RatedPage>("rated-page", presetId);
    const v = await newContext(browser, undefined, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await v.page.goto(`/p/${shop.slug}`);
    await v.page.evaluate(() => document.fonts.ready);
    const block = v.page.locator("[data-rating]");
    await block.scrollIntoViewIfNeeded();
    await v.page.waitForTimeout(1_000);

    const shift = await v.page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let sum = 0;
          new PerformanceObserver((list) => {
            for (const e of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) sum += e.value;
          }).observe({ type: "layout-shift", buffered: true });
          setTimeout(() => resolve(sum), 300);
        }),
    );
    expect(shift).toBeLessThan(0.02);

    await block.screenshot({ path: testInfo.outputPath(`${presetId}-rating.png`) });
    await v.page.screenshot({ path: testInfo.outputPath(`${presetId}-page.png`), fullPage: true });

    // Tapping 2 stars fills them with the page's accent colour (and opens the note form; nothing is sent yet).
    await v.page.getByRole("button", { name: "2 stars" }).click();
    const colours = () =>
      block.evaluate((el) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--t-accent)";
        el.appendChild(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        const star = el.querySelector('button[data-filled="true"] svg');
        return { star: star ? getComputedStyle(star).color : "", accent };
      });
    await expect.poll(async () => {
      const c = await colours();
      return c.star === c.accent;
    }).toBe(true);
    await block.screenshot({ path: testInfo.outputPath(`${presetId}-rating-form.png`) });

    await v.page.getByLabel("What could have been better?").fill(NOTE);
    await expect(v.page.getByRole("button", { name: "Submit" })).toBeEnabled();
    await v.page.getByRole("button", { name: "Submit" }).click();
    await expect(v.page.getByText("Thank you for telling us")).toBeVisible();
    await v.page.waitForTimeout(1_500);
    await block.screenshot({ path: testInfo.outputPath(`${presetId}-rating-thanks.png`) });

    // A fresh visit tapping 5 stars on a page without a Google link: the drawn smile thank-you.
    await v.page.reload();
    await block.scrollIntoViewIfNeeded();
    await v.page.getByRole("button", { name: "5 stars" }).click();
    await expect(v.page.getByText("Thank you!", { exact: true })).toBeVisible();
    await expect(block.locator('svg[data-emoji="smile"]')).toBeVisible();
    await v.page.waitForTimeout(1_500);
    await block.screenshot({ path: testInfo.outputPath(`${presetId}-rating-five.png`) });

    expect(v.cspErrors).toEqual([]);
    await v.context.close();
  });
}
