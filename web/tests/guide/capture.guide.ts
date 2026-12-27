import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import {
  Authenticator,
  fillCode,
  fixture,
  newContext,
  ownerSignIn,
  readPrintFile,
  userSignIn,
  waitForMail,
  WEB_DIR,
  type OwnerFixture,
} from "../e2e/support/helpers";

/**
 * Records the screens for the in-app guides (`npm run guide:capture`). It drives the real app through the
 * whole card journey on a throwaway database, saves one screenshot per step with the spot to tap, and
 * writes src/lib/guide/customer.json and owner.json. Run it again after changing any screen the guides show.
 *
 * Customer screens go to public/guide (anyone may see them). Console screens go to guide-assets, served
 * only to a signed-in owner by /api/owner/guide/{file}.
 */
type Target = { x: number; y: number; w: number; h: number };
type Shot = { src: string; w: number; h: number; target?: Target };
type Screen = { m: Shot; d?: Shot };

const PHONE = { width: 390, height: 760 };
const DESKTOP = { width: 1280, height: 800 };
const PASSWORD = "harbour violet sparrow candle 77";
const CUSTOMER_DIR = path.join(WEB_DIR, "public", "guide");
const OWNER_DIR = path.join(WEB_DIR, "guide-assets");
/** Two files, so the public site never ships the console guide's text. */
const MANIFESTS = path.join(WEB_DIR, "src", "lib", "guide");

const screens = new Map<string, Screen>();

async function frame(page: Page, key: string, variant: "m" | "d", owner: boolean, target?: Locator): Promise<Shot> {
  const size = variant === "m" ? PHONE : DESKTOP;
  await page.setViewportSize(size);
  await page.waitForTimeout(900);
  let spot: Target | undefined;
  if (target) {
    const el = target.first();
    await el.waitFor({ state: "visible" });
    // Scroll only when the spot is off screen or under the bottom bar, so headers stay in the picture.
    let box = await el.boundingBox();
    if (!box || box.y < 70 || box.y + box.height > size.height - 110) {
      await el.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    }
    await page.waitForTimeout(600);
    box = await el.boundingBox();
    if (!box) throw new Error(`no box for ${key}`);
    spot = { x: box.x / size.width, y: box.y / size.height, w: box.width / size.width, h: box.height / size.height };
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
  }
  await page.evaluate(showRealAddresses);
  const png = await page.screenshot({ type: "png" });
  const image = sharp(png).resize({ width: variant === "m" ? 640 : 1440, withoutEnlargement: true }).webp({ quality: 74 });
  const file = `${key}-${variant}.webp`;
  writeFileSync(path.join(owner ? OWNER_DIR : CUSTOMER_DIR, file), await image.toBuffer());
  return { src: owner ? `/api/owner/guide/${file}` : `/guide/${file}`, w: size.width, h: size.height, ...(spot ? { target: spot } : {}) };
}

/** The test stack runs on localhost with made-up owner addresses: show the real domain instead. */
function showRealAddresses() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    const next = text.replace(/localhost:3100/g, "designtotap.in").replace(/owner[\w-]*@example\.test/g, "owner@designtotap.in");
    if (next !== text) node.textContent = next;
  }
}

/** A customer screen (phone only). */
async function phone(page: Page, key: string, target?: Locator) {
  screens.set(key, { m: await frame(page, key, "m", false, target) });
}

/** A console screen, on a phone and on a computer. */
async function console_(page: Page, key: string, target?: (p: Page) => Locator) {
  const m = await frame(page, key, "m", true, target?.(page));
  const d = await frame(page, key, "d", true, target?.(page));
  screens.set(key, { m, d });
}

test("record the guide screens", async ({ browser }) => {
  rmSync(CUSTOMER_DIR, { recursive: true, force: true });
  rmSync(OWNER_DIR, { recursive: true, force: true });
  mkdirSync(CUSTOMER_DIR, { recursive: true });
  mkdirSync(OWNER_DIR, { recursive: true });
  mkdirSync(MANIFESTS, { recursive: true });

  const owner = fixture<OwnerFixture>("owner");
  const auth = new Authenticator(owner.totpSecret);
  const admin = await newContext(browser, undefined, { viewport: DESKTOP, deviceScaleFactor: 2 });
  const o = admin.page;
  // The first-visit banner is not part of the guide.
  await admin.context.addInitScript(() => window.localStorage.setItem("dtt-owner-guide-seen", "1"));
  await ownerSignIn(o, owner, auth);

  /** Answers the authenticator prompt, recording it the first time. */
  const stepUp = async () => {
    const dialog = o.getByRole("dialog", { name: "Confirm it's you" });
    try {
      await dialog.waitFor({ state: "visible", timeout: 6000 });
    } catch {
      return;
    }
    if (!screens.has("o-code")) {
      await console_(o, "o-code", (p) => p.getByRole("dialog").getByLabel("Authenticator code digit 1"));
    }
    await fillCode(o, "Authenticator code", await auth.next());
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog).toBeHidden();
  };

  // ---- Batch and print file
  await console_(o, "o-generate", (p) => p.getByRole("button", { name: "Generate batch" }));
  await o.getByRole("button", { name: "Generate batch" }).click();
  const make = o.getByRole("dialog");
  await make.getByLabel("Batch name").fill("Shop launch");
  await make.getByLabel("How many codes").fill("4");
  await console_(o, "o-generate-form", (p) => p.getByRole("dialog").getByRole("button", { name: "Generate 4 codes" }));
  await make.getByRole("button", { name: "Generate 4 codes" }).click();
  await expect(make.getByRole("heading", { name: "Batch ready" })).toBeVisible({ timeout: 90_000 });
  await make.getByRole("link", { name: "Open batch" }).click();
  await expect(o.getByRole("button", { name: "Print file (once)" })).toBeEnabled({ timeout: 60_000 });
  await console_(o, "o-print", (p) => p.getByRole("button", { name: "Print file (once)" }));
  await o.getByRole("button", { name: "Print file (once)" }).click();
  const confirm = o.getByRole("dialog", { name: "Download the print file?" });
  const download = o.waitForEvent("download");
  await confirm.getByRole("button", { name: "Download print file" }).click();
  await stepUp();
  const { cards } = readPrintFile(await (await download).path());
  const [first, second, third] = [cards[0]!, cards[1]!, cards[2]!];

  // ---- Sell at the counter
  await o.goto("/ar-hq/sell");
  await o.getByLabel("QR ID or scanned link").fill(first.printedId);
  await console_(o, "o-sell", (p) => p.getByRole("button", { name: "Mark as sold" }));
  await o.getByRole("button", { name: "Mark as sold" }).click();
  await expect(o.getByText("Marked as sold")).toBeVisible();
  await o.getByLabel("QR ID or scanned link").fill(second.printedId);
  await o.getByRole("button", { name: "Mark as sold" }).click();
  await expect(o.getByText("Marked as sold")).toBeVisible();

  // ---- Customer: scan, card code, sign-up
  const buyer = { email: "asha.verma@example.com", name: "Asha Verma", business: "Verma Sweet House" };
  const customer = await newContext(browser, undefined, { viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const c = customer.page;
  await c.goto(`/q/${first.publicId}`);
  await phone(c, "c-scan", c.getByRole("button", { name: "Start setup" }));
  await c.getByRole("button", { name: "Start setup" }).click();
  await c.getByLabel("Card code").fill(first.code);
  await expect(c.getByRole("button", { name: "Continue" })).toBeEnabled();
  await phone(c, "c-code", c.getByRole("button", { name: "Continue" }));
  await c.getByRole("button", { name: "Continue" }).click();
  await c.getByLabel("Email", { exact: true }).fill(buyer.email);
  await c.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await c.getByLabel("Type the password again").fill(PASSWORD);
  await c.getByLabel("Your name").fill(buyer.name);
  await c.getByLabel("Business or page name").fill(buyer.business);
  await c.getByLabel("Phone").fill("98765 43210");
  await expect(c.getByRole("button", { name: "Send for approval" })).toBeEnabled();
  await phone(c, "c-signup", c.getByRole("button", { name: "Send for approval" }));
  await c.getByRole("button", { name: "Send for approval" }).click();
  await expect(c.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();
  await phone(c, "c-waiting");

  // ---- Owner approves
  const after = Date.now();
  await o.goto("/ar-hq");
  await expect(o.locator("main").getByText(buyer.business).first()).toBeVisible();
  await console_(o, "o-waiting", (p) => p.locator("main").getByRole("link", { name: "Users" }));
  await o.goto("/ar-hq/users");
  const row = o.getByRole("listitem").filter({ hasText: buyer.email });
  await expect(row).toBeVisible();
  await console_(o, "o-approve", (p) => p.getByRole("listitem").filter({ hasText: buyer.email }).getByRole("button", { name: "Approve" }));
  await row.getByRole("button", { name: "Approve" }).click();
  await stepUp();
  const sent = o.getByRole("dialog", { name: "Approved" });
  await expect(sent).toBeVisible();
  await console_(o, "o-approved", (p) => p.getByRole("dialog", { name: "Approved" }).getByRole("button", { name: "Done" }));
  await sent.getByRole("button", { name: "Done" }).click();

  // ---- Customer: email code, first sign-in, page
  const mail = await waitForMail(buyer.email, "approval_code", { after });
  const approval = /\b(\d{6})\b/.exec(mail.text)![1]!;
  const inbox = await customer.context.newPage();
  await inbox.setViewportSize(PHONE);
  // Mail apps lay messages out at phone width.
  await inbox.setContent("<meta name=viewport content='width=device-width, initial-scale=1'>" + mail.html);
  await phone(inbox, "c-email");
  await inbox.close();

  await c.goto("/login");
  await c.getByLabel("Email", { exact: true }).fill(buyer.email);
  await c.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await phone(c, "c-signin", c.getByRole("button", { name: "Sign in" }));
  await userSignIn(c, buyer.email, PASSWORD);
  await expect(c.getByRole("heading", { name: "You're approved" })).toBeVisible();
  await c.getByLabel("Approval code digit 1").fill(approval);
  await phone(c, "c-approval", c.getByRole("button", { name: "Verify and continue" }));
  await c.getByRole("button", { name: "Verify and continue" }).click();
  await expect(c).toHaveURL(/\/dashboard\/start$/);
  await phone(c, "c-type", c.getByRole("button", { name: "Business", exact: true }));
  await c.getByRole("button", { name: "Business", exact: true }).click();
  await c.getByRole("button", { name: "Next" }).click();
  await phone(c, "c-template", c.getByRole("button", { name: "Start editing" }));
  await c.getByRole("button", { name: "Start editing" }).click();
  await expect(c).toHaveURL(/\/dashboard\/editor$/);
  await c.getByRole("button", { name: /^Buttons/ }).click();
  await c.getByPlaceholder("Phone number").first().fill("98765 43210");
  await phone(c, "c-details", c.getByPlaceholder("Phone number"));
  await c.getByRole("button", { name: "All sections" }).click();
  await c.getByRole("button", { name: /^About/ }).click();
  await c.getByLabel("About", { exact: true }).fill("Fresh pedas and barfi, made every morning.");
  await phone(c, "c-publish", c.getByRole("button", { name: /^Publish/ }));
  await c.getByRole("button", { name: /^Publish/ }).click();
  await expect(c.getByRole("dialog", { name: "You're live." })).toBeVisible();
  await c.goto(`/q/${first.publicId}`);
  await expect(c).toHaveURL(/\/p\//);
  await phone(c, "c-live");

  // ---- Owner: managing cards
  await o.goto("/ar-hq/codes");
  const active = o.getByRole("region", { name: "Active cards" }).getByRole("listitem");
  await expect(active.first()).toBeVisible();
  await console_(o, "o-active", (p) => p.getByRole("region", { name: "Active cards" }).getByRole("listitem").first());
  await console_(o, "o-preview", (p) => p.getByRole("region", { name: "Active cards" }).getByRole("link", { name: "Preview what a scan shows" }));
  const stock = () => o.getByRole("region", { name: "Not active" }).getByRole("listitem").filter({ hasText: third.printedId });
  await console_(o, "o-deactivate", () => stock().getByRole("button", { name: "Deactivate", exact: true }));
  await stock().getByRole("button", { name: "Deactivate", exact: true }).click();
  await console_(o, "o-deactivate-ok", (p) => p.getByRole("dialog").getByRole("button", { name: "Deactivate", exact: true }));
  await o.getByRole("dialog").getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(stock().getByRole("button", { name: "Activate", exact: true })).toBeVisible();
  await console_(o, "o-activate", () => stock().getByRole("button", { name: "Activate", exact: true }));

  await o.goto("/ar-hq/batches");
  await console_(o, "o-batches");
  await o.goto("/ar-hq/businesses");
  await expect(o.getByText(buyer.business).first()).toBeVisible();
  await console_(o, "o-businesses");
  await o.goto("/ar-hq/security");
  await console_(o, "o-security", (p) => p.getByRole("button", { name: "Sign out everywhere" }));
  await o.goto("/ar-hq");
  await console_(o, "o-overview");

  writeManifest();
  await admin.context.close();
  await customer.context.close();
});

/** The guides: which screen, whose screen, and one plain sentence each. */
function writeManifest() {
  const step = (key: string, caption: string) => {
    const screen = screens.get(key);
    if (!screen) throw new Error(`missing screen ${key}`);
    return { key, who: key.startsWith("c-") ? "customer" : "owner", caption, ...screen };
  };
  const manifest = {
    customer: [
      step("c-scan", "Scan the QR on your card, or tap it with your phone. Then tap Start setup."),
      step("c-code", "Scratch the panel on the back of the card. Type the code and tap Continue."),
      step("c-signup", "Enter your email, a password, your name and shop name. Tap Send for approval."),
      step("c-waiting", "The shop checks your details. There is nothing to do until their email arrives."),
      step("c-email", "When the shop approves, you get an email with a 6-digit code."),
      step("c-signin", "Open Sign in and type your email and password."),
      step("c-approval", "Type the 6-digit code from the email. The card is now yours for good."),
      step("c-type", "Pick what your card should open."),
      step("c-template", "Pick a design, then tap Start editing."),
      step("c-details", "Add your details, such as your phone number."),
      step("c-publish", "Tap Publish to put your page live."),
      step("c-live", "Done. Anyone who scans or taps your card sees your page."),
    ],
    activate: [
      step("o-sell", "At the counter, open Sell. Type or scan the card ID and tap Mark as sold."),
      step("c-scan", "The customer scans the card and taps Start setup."),
      step("c-code", "They type the code from under the scratch panel."),
      step("c-signup", "They send their details for approval."),
      step("o-waiting", "You see them under Waiting for approval. Tap Users."),
      step("o-approve", "Check the name and shop, then tap Approve."),
      step("o-code", "If asked, type the 6-digit code from your authenticator app."),
      step("o-approved", "Done. The customer is emailed a 6-digit code."),
      step("c-email", "The customer finds the code in their email."),
      step("c-approval", "They sign in and type the code."),
      step("o-active", "The card now shows under Active cards, with the shop's name."),
    ],
    dashboard: [
      step("o-overview", "Overview shows your cards, recent batches and who is waiting for you."),
      step("o-generate", "Tap Generate batch to make new cards."),
      step("o-generate-form", "Name the batch, choose how many cards, then tap Generate."),
      step("o-print", "Download the print file. It works only once, so send it straight to your printer."),
      step("o-code", "Important actions ask for the code from your authenticator app."),
      step("o-sell", "When you sell a card, mark it as sold. Only sold cards can be set up."),
      step("o-approve", "Users: approve, reject or hold new sign-ups."),
      step("o-active", "Codes: active cards are listed first, with the shop's name."),
      step("o-preview", "The arrow button shows what a scan of that card opens."),
      step("o-deactivate", "Lost or stolen card? Tap Deactivate."),
      step("o-deactivate-ok", "Confirm. A deactivated card can't be sold or set up."),
      step("o-activate", "Tap Activate whenever you want it back."),
      step("o-batches", "Batches: each print run and how many of its cards are active."),
      step("o-businesses", "Businesses: every published page."),
      step("o-security", "Security: add a passkey, or sign out on every device."),
    ],
  };
  const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
  writeFileSync(path.join(MANIFESTS, "customer.json"), json(manifest.customer));
  writeFileSync(path.join(MANIFESTS, "owner.json"), json({ activate: manifest.activate, dashboard: manifest.dashboard }));
}
