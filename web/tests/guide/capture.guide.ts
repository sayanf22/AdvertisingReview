import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import { Authenticator, fillCode, fixture, newContext, readPrintFile, userSignIn, waitForMail, WEB_DIR, type OwnerFixture } from "../e2e/support/helpers";

/**
 * Records the screens for the in-app guides (`npm run guide:capture`). It drives the real app through
 * sign-in, the whole card journey and every console task on a throwaway database, saves one screenshot
 * per step with the spot to tap, and writes src/lib/guide/public.json and owner.json. Run it again after
 * changing any screen the guides show.
 *
 * Customer and sign-in screens go to public/guide (anyone may see them). Console screens go to
 * guide-assets, served only to a signed-in owner by /api/owner/guide/{file}.
 */
type Target = { x: number; y: number; w: number; h: number };
type Shot = { src: string; w: number; h: number; target?: Target };
type Screen = { m: Shot; d?: Shot };

const PHONE = { width: 390, height: 760 };
const DESKTOP = { width: 1280, height: 800 };
const PASSWORD = "harbour violet sparrow candle 77";
const PUBLIC_DIR = path.join(WEB_DIR, "public", "guide");
const OWNER_DIR = path.join(WEB_DIR, "guide-assets");
const MANIFESTS = path.join(WEB_DIR, "src", "lib", "guide");

const screens = new Map<string, Screen>();

/**
 * The test stack runs on localhost with made-up addresses: show the real domain, and a neutral email in
 * sign-in fields. Input values are put back after the screenshot.
 */
function tidy() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    const next = text.replace(/localhost:3100/g, "designtotap.in").replace(/owner[\w-]*@example\.test/g, "owner@designtotap.in");
    if (next !== text) node.textContent = next;
  }
  const changed: [HTMLInputElement, string][] = [];
  for (const input of document.querySelectorAll<HTMLInputElement>("input")) {
    if (/owner[\w-]*@example\.test/.test(input.value)) {
      changed.push([input, input.value]);
      input.value = "you@example.com";
    }
  }
  (window as unknown as { __restore: () => void }).__restore = () => changed.forEach(([el, v]) => (el.value = v));
}

async function frame(page: Page, key: string, variant: "m" | "d", privateShot: boolean, target?: Locator): Promise<Shot> {
  const size = variant === "m" ? PHONE : DESKTOP;
  await page.setViewportSize(size);
  await page.waitForTimeout(900);
  let spot: Target | undefined;
  if (target) {
    const el = target.first();
    await el.waitFor({ state: "visible" });
    // Scroll only when the spot is off screen or under a bottom bar, so headers stay in the picture.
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
  await page.evaluate(tidy);
  const png = await page.screenshot({ type: "png" });
  await page.evaluate(() => (window as unknown as { __restore?: () => void }).__restore?.());
  const image = sharp(png).resize({ width: variant === "m" ? 640 : 1440, withoutEnlargement: true }).webp({ quality: 76 });
  const file = `${key}-${variant}.webp`;
  writeFileSync(path.join(privateShot ? OWNER_DIR : PUBLIC_DIR, file), await image.toBuffer());
  return { src: privateShot ? `/api/owner/guide/${file}` : `/guide/${file}`, w: size.width, h: size.height, ...(spot ? { target: spot } : {}) };
}

/** A customer screen (phone only, public). */
async function phone(page: Page, key: string, target?: Locator) {
  screens.set(key, { m: await frame(page, key, "m", false, target) });
}

/** A console screen, on a phone and on a computer. Sign-in screens (`l-`) are public, the rest private. */
async function both(page: Page, key: string, target?: (p: Page) => Locator) {
  const privateShot = !key.startsWith("l-");
  const m = await frame(page, key, "m", privateShot, target?.(page));
  const d = await frame(page, key, "d", privateShot, target?.(page));
  screens.set(key, { m, d });
}

test("record the guide screens", async ({ browser }) => {
  for (const dir of [PUBLIC_DIR, OWNER_DIR]) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }

  const owner = fixture<OwnerFixture>("owner");
  const auth = new Authenticator(owner.totpSecret);
  const admin = await newContext(browser, undefined, { viewport: DESKTOP, deviceScaleFactor: 2 });
  const o = admin.page;
  // The first-visit banner is not part of the guide.
  await admin.context.addInitScript(() => window.localStorage.setItem("dtt-owner-guide-seen", "1"));

  // ---- Sign in
  await o.goto("/ar-hq/login");
  await both(o, "l-open", (p) => p.getByLabel("Email", { exact: true }));
  await both(o, "l-passkey", (p) => p.getByRole("button", { name: "Use a passkey" }));
  await o.getByLabel("Email", { exact: true }).fill(owner.email);
  await o.getByLabel("Password", { exact: true }).fill(owner.password);
  await expect(o.getByRole("button", { name: "Continue" })).toBeEnabled();
  await both(o, "l-details", (p) => p.getByRole("button", { name: "Continue" }));
  await o.getByRole("button", { name: "Continue" }).click();
  await expect(o.getByLabel("Authenticator code digit 1")).toBeVisible();
  await both(o, "l-code", (p) => p.getByLabel("Authenticator code digit 1"));
  await o.getByRole("button", { name: "Use a backup code" }).click();
  await both(o, "l-backup", (p) => p.getByLabel("Backup code"));
  await o.getByRole("button", { name: "Use the app code" }).click();
  await fillCode(o, "Authenticator code", await auth.next());
  await o.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(o.getByRole("heading", { name: "Overview" })).toBeVisible();
  await both(o, "o-overview");

  /** Answers the authenticator prompt, recording it the first time. */
  const stepUp = async () => {
    const dialog = o.getByRole("dialog", { name: "Confirm it's you" });
    try {
      await dialog.waitFor({ state: "visible", timeout: 6000 });
    } catch {
      return;
    }
    if (!screens.has("o-code")) await both(o, "o-code", (p) => p.getByRole("dialog", { name: "Confirm it's you" }).getByLabel("Authenticator code digit 1"));
    await fillCode(o, "Authenticator code", await auth.next());
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog).toBeHidden();
  };

  // ---- Batch: generate (one code), download, print, in stock
  await both(o, "o-generate", (p) => p.getByRole("button", { name: "Generate batch" }));
  await o.getByRole("button", { name: "Generate batch" }).click();
  const make = o.getByRole("dialog");
  await make.getByLabel("Batch name").fill("Shop launch");
  await make.getByLabel("How many codes").fill("4");
  await both(o, "o-generate-form", (p) => p.getByRole("dialog").getByRole("button", { name: "Generate 4 codes" }));
  await make.getByRole("button", { name: "Generate 4 codes" }).click();
  await stepUp();
  const ready = o.getByRole("dialog", { name: "Batch ready" });
  await expect(ready).toBeVisible({ timeout: 90_000 });
  await both(o, "o-batch-ready", (p) => p.getByRole("dialog", { name: "Batch ready" }).getByRole("button", { name: "Download print file" }));
  const download = o.waitForEvent("download");
  await ready.getByRole("button", { name: "Download print file" }).click();
  const { cards } = readPrintFile(await (await download).path());
  const [first, third] = [cards[0]!, cards[2]!];
  await expect(ready.getByText("Print file downloaded.")).toBeVisible();
  await ready.getByRole("link", { name: "Open batch" }).click();
  await expect(o.getByRole("button", { name: "Mark 4 as in stock" })).toBeVisible();
  await both(o, "o-stock", (p) => p.getByRole("button", { name: "Mark 4 as in stock" }));
  await o.getByRole("button", { name: "Mark 4 as in stock" }).click();
  await expect(o.getByText("Done. These cards are on the shelf.", { exact: false })).toBeVisible();
  await both(o, "o-export", (p) => p.getByRole("button", { name: "Export list" }));

  // ---- Customer: scan, sign-up (no card code, no sale step)
  const buyer = { email: "asha.verma@example.com", name: "Asha Verma", business: "Verma Sweet House" };
  const customer = await newContext(browser, undefined, { viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const c = customer.page;
  await c.goto(`/q/${first.publicId}`);
  await phone(c, "c-scan", c.getByRole("button", { name: "Start setup" }));
  await c.getByRole("button", { name: "Start setup" }).click();
  await c.getByLabel("Email", { exact: true }).fill(buyer.email);
  await c.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await c.getByLabel("Type the password again").fill(PASSWORD);
  await c.getByLabel("Your name").fill(buyer.name);
  await c.getByLabel("Mobile number").fill("98765 43210");
  await c.getByLabel("Business name").fill(buyer.business);
  await phone(c, "c-signup", c.getByLabel("Email", { exact: true }));
  const consent = c.getByLabel("I have read the Privacy Notice and agree to the Terms of Use.");
  await consent.check();
  await expect(c.getByRole("button", { name: "Send for approval" })).toBeEnabled();
  await phone(c, "c-consent", consent);
  await c.getByRole("button", { name: "Send for approval" }).click();
  await expect(c.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();
  await phone(c, "c-waiting");

  // ---- Owner approves
  const after = Date.now();
  await o.goto("/ar-hq");
  await expect(o.locator("main").getByText(buyer.business).first()).toBeVisible();
  await both(o, "o-waiting", (p) => p.locator("main").getByRole("link", { name: "Users" }));
  await o.goto("/ar-hq/users");
  const row = (p: Page) => p.getByRole("listitem").filter({ hasText: buyer.email });
  await expect(row(o)).toBeVisible();
  await both(o, "o-review", (p) => row(p).getByRole("link", { name: "+919876543210" }));
  await both(o, "o-reject", (p) => row(p).getByRole("button", { name: "Reject" }));
  await both(o, "o-approve", (p) => row(p).getByRole("button", { name: "Approve" }));
  await row(o).getByRole("button", { name: "Approve" }).click();
  await stepUp();
  const sent = o.getByRole("dialog", { name: "Approved" });
  await expect(sent).toBeVisible();
  await both(o, "o-approved", (p) => p.getByRole("dialog", { name: "Approved" }).getByRole("button", { name: "Done" }));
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
  await phone(c, "c-forgot", c.getByRole("link", { name: "Forgot password?" }));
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
  await phone(c, "c-editor", c.getByRole("button", { name: /^Buttons/ }));
  await c.getByRole("button", { name: /^Buttons/ }).click();
  await c.getByPlaceholder("Phone number").first().fill("98765 43210");
  await phone(c, "c-details", c.getByPlaceholder("Phone number").first());
  await c.getByRole("button", { name: "All sections" }).click();
  await c.getByRole("button", { name: /^About/ }).click();
  await c.getByLabel("About", { exact: true }).fill("Fresh pedas and barfi, made every morning.");
  await c.getByRole("tab", { name: "Design" }).click();
  await phone(c, "c-design", c.getByRole("tab", { name: "Design" }));
  await phone(c, "c-publish", c.getByRole("button", { name: /^Publish/ }));
  await c.getByRole("button", { name: /^Publish/ }).click();
  await expect(c.getByRole("dialog", { name: "You're live." })).toBeVisible();
  await c.goto(`/q/${first.publicId}`);
  await expect(c).toHaveURL(/\/p\//);
  await phone(c, "c-live");
  await c.goto("/dashboard");
  await phone(c, "c-home");
  await c.goto("/dashboard/qr");
  await phone(c, "c-myqr", c.getByRole("button", { name: "PNG" }));
  // The home page as a visitor sees it (a signed-in shop is sent on to its dashboard).
  const visitor = await newContext(browser, undefined, { viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await visitor.page.goto("/");
  // The home page fades its sections in; let it settle before the footer is shot.
  await visitor.page.waitForTimeout(6000);
  await phone(visitor.page, "c-legal", visitor.page.getByRole("contentinfo").getByRole("link", { name: "Privacy Notice" }));
  await visitor.context.close();

  // ---- Owner: platform traffic, shops and cards
  await o.goto("/ar-hq");
  const traffic = (p: Page) => p.getByRole("region", { name: "Traffic" });
  await expect(traffic(o).getByRole("heading", { name: "Traffic" })).toBeVisible();
  await expect(traffic(o).getByRole("radio", { name: "30 days" })).toBeVisible();
  await both(o, "o-traffic", (p) => traffic(p).getByRole("heading", { name: "Traffic" }));
  await o.goto("/ar-hq/users?tab=approved");
  await both(o, "o-users-active", (p) => row(p).getByRole("link", { name: "Details" }));
  await row(o).getByRole("link", { name: "Details" }).click();
  await expect(o.getByRole("heading", { level: 1, name: buyer.business })).toBeVisible();
  const shopCards = (p: Page) => p.getByRole("region", { name: "Cards" });
  await expect(shopCards(o).getByText(first.printedId)).toBeVisible();
  await both(o, "o-user-detail", (p) => shopCards(p).getByRole("heading", { name: "Cards" }));
  await expect(traffic(o).getByText("Page views")).toBeVisible();
  await both(o, "o-user-traffic", (p) => traffic(p).getByRole("heading", { name: "Traffic" }));
  await o.goto("/ar-hq/codes");
  const activeCards = (p: Page) => p.getByRole("region", { name: "Active cards" });
  await expect(activeCards(o).getByRole("listitem").first()).toBeVisible();
  await both(o, "o-active", (p) => activeCards(p).getByRole("listitem").first());
  await activeCards(o).getByRole("button", { name: "Download QR" }).first().click();
  const qrSheet = (p: Page) => p.getByRole("dialog", { name: "Download QR" });
  await expect(qrSheet(o)).toBeVisible();
  await both(o, "o-qr-download", (p) => qrSheet(p).getByRole("button", { name: "SVG" }));
  await qrSheet(o).getByRole("button", { name: "Close" }).click();
  await expect(qrSheet(o)).toBeHidden();
  await o.getByRole("button", { name: "What do the statuses mean?" }).click();
  await both(o, "o-status", (p) => p.getByRole("button", { name: "What do the statuses mean?" }));
  await o.getByRole("button", { name: "What do the statuses mean?" }).click();
  await both(o, "o-preview", (p) => activeCards(p).getByRole("link", { name: "Preview what a scan shows" }));
  await activeCards(o).getByRole("button", { name: "Replace" }).click();
  const replace = o.getByRole("dialog", { name: "Replace card" });
  const spare = cards[1]!;
  await replace.getByLabel("New card", { exact: true }).fill(spare.printedId);
  await replace.getByRole("radio", { name: new RegExp(spare.printedId) }).check();
  await expect(replace.getByText(`Chosen: ${spare.printedId}`)).toBeVisible();
  await replace.getByLabel("Reason").fill("Card damaged by water");
  await both(o, "o-replace", (p) => p.getByRole("dialog", { name: "Replace card" }).getByRole("switch", { name: "Keep the old card working" }));
  await replace.getByRole("button", { name: "Close" }).click();
  await expect(replace).toBeHidden();
  await activeCards(o).getByRole("button", { name: "More cards" }).first().click();
  const more = (p: Page) => p.getByRole("dialog", { name: "More cards for this shop" });
  await expect(more(o)).toBeVisible();
  await both(o, "o-more-cards", (p) => more(p).getByRole("radiogroup", { name: "Kind of card" }));
  await more(o).getByRole("button", { name: "Close" }).click();
  await expect(more(o)).toBeHidden();
  const stock = (p: Page) => p.getByRole("region", { name: "Not active" }).getByRole("listitem").filter({ hasText: third.printedId });
  await both(o, "o-deactivate", (p) => stock(p).getByRole("button", { name: "Deactivate", exact: true }));
  await stock(o).getByRole("button", { name: "Deactivate", exact: true }).click();
  await both(o, "o-deactivate-ok", (p) => p.getByRole("dialog").getByRole("button", { name: "Deactivate", exact: true }));
  await o.getByRole("dialog").getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(stock(o).getByRole("button", { name: "Activate", exact: true })).toBeVisible();
  await both(o, "o-activate", (p) => stock(p).getByRole("button", { name: "Activate", exact: true }));

  await o.goto("/ar-hq/batches");
  await both(o, "o-batches", (p) => p.locator("main a[href*='/ar-hq/batches/']").first());
  await o.goto("/ar-hq/businesses");
  await expect(o.getByText(buyer.business).first()).toBeVisible();
  await both(o, "o-pages", (p) => p.getByRole("link", { name: "Details" }).first());
  await o.goto("/ar-hq/security");
  await both(o, "o-security", (p) => p.getByRole("button", { name: "Sign out everywhere" }));
  await o.goto("/ar-hq/help");
  await both(o, "o-help", (p) => p.getByRole("link", { name: "How to use" }));

  writeManifests();
  await admin.context.close();
  await customer.context.close();
});

/** The guides: which screen, whose screen, what to do and why. */
function writeManifests() {
  const step = (key: string, caption: string, detail: string) => {
    const screen = screens.get(key);
    if (!screen) throw new Error(`missing screen ${key}`);
    return { key, who: key.startsWith("c-") ? "customer" : "owner", caption, detail, ...screen };
  };

  const login = [
    step("l-open", "Open the owner sign-in page.", "Go to designtotap.in/ar-hq/login on your phone or computer. Keep this address to yourself: it isn't linked anywhere on the site."),
    step("l-details", "Type your email and password, then tap Continue.", "A quick robot check runs by itself. After 5 wrong tries, sign-in pauses for 15 minutes to stop guessing."),
    step("l-code", "Open your authenticator app and type the 6-digit code.", "Google or Microsoft Authenticator shows a new code every 30 seconds. Type the one on screen now, then tap Sign in."),
    step("l-backup", "Lost your phone? Tap Use a backup code.", "Type one of the 10 backup codes you saved when the account was made. Each one works once, so cross it off after using it."),
    step("l-passkey", "Faster next time: use a passkey.", "After you add a passkey on the Security page, tap Use a passkey here and unlock with your fingerprint or face. No password or code needed."),
  ];
  const signedIn = step("o-overview", "You're in. You stay signed in on this device for 7 days.", "Important actions still ask for your authenticator code. Sign out from the button at the bottom of the menu when you're done on a shared computer.");

  const dashboard = [
    step("o-overview", "Overview is your home screen.", "It shows how many cards you have, how many are active or in stock, your latest batches, and anyone waiting for your approval."),
    step("o-traffic", "Traffic on Overview shows every shop's visits together.", "Views, QR scans, NFC taps, shared-link views, visitors and button clicks, for 7 or 30 days, and the 5 busiest shops. Visitors are counted once per day. Phone and email taps are approximate."),
    step("o-generate", "To make new cards, tap Generate batch.", "A batch is one print run, from 1 to 5,000 cards. Each card gets its own QR and ID."),
    step("o-generate-form", "Name the batch, choose how many cards, then tap Generate.", "Use a name you'll recognise later, such as the month or the market you're printing for."),
    step("o-code", "Type the 6-digit code from your authenticator app.", "Generating cards and other important actions ask for it, so nobody else can use your account. It then stays valid for 10 minutes."),
    step("o-batch-ready", "Tap Download print file and send it to your printer.", "It has the front of every card and a list of the card links. You can download it again from the batch page."),
    step("o-stock", "When the printed cards arrive, tap Mark as in stock.", "Until then the cards show as Not in stock yet. Only cards in stock can be set up, and you approve every sign-up."),
    step("o-export", "Export list downloads the batch's card IDs, links and statuses.", "Keep it for your records, or use the links to write NFC tags."),
    step("o-waiting", "When someone sets up a card, they show under Waiting for approval.", "The Users button in the menu also shows a number. You get an email too."),
    step("o-review", "In Users, check who sent the request: name, mobile number and email.", "Anyone holding a card in stock can send a request, so call the number if you're not sure it's really them."),
    step("o-approve", "All good? Tap Approve.", "The customer is emailed a 6-digit code to finish setting up. You never see that code."),
    step("o-reject", "Something not right? Tap Reject or Hold card.", "Reject deletes the request and puts the card back in stock. Hold card blocks the card if it looks like someone else's."),
    step("o-users-active", "The Active tab lists every shop. Tap Details to open one.", "Deactivate on this list switches off the whole shop: its page goes offline and they are signed out. Activate brings everything back."),
    step("o-user-detail", "Details shows one shop: account, cards, page, sign-ins and history.", "Each card has Download QR, Replace and Switch off. The Page box says if the page is live. The Timeline lists what happened, newest first."),
    step("o-user-traffic", "Further down, Traffic shows that shop's visits.", "The same report the shop sees: views, scans, taps, visitors and clicks for 7, 30 or 90 days. Visitors are counted once per day."),
    step("o-active", "Codes lists every card. Active cards come first, with the shop's name and email.", "Each active card also shows the owner, the page type and its scans and visitors in the last 30 days. Search by email, phone number, name or card ID. Cards not set up yet, waiting for you or switched off are under Not active."),
    step("o-qr-download", "Need the QR again? Tap the QR button on the card, then PNG or SVG.", "It is the same QR as the printed card and opens the same page. SVG is best for printing."),
    step("o-status", "Not sure what a status means? Tap What do the statuses mean?", "Each status gets one plain sentence, for example In stock: ready, whoever has it can send a sign-up request."),
    step("o-preview", "The arrow button shows what a scan of that card opens.", "It opens in a new tab, so you stay in the console. Your preview isn't counted as a scan."),
    step("o-replace", "A shop's card is damaged or lost? Tap Replace.", "Pick the new card from the list or scan it. Choose whether the old card keeps working. Add a short reason. The shop keeps its page and numbers."),
    step("o-more-cards", "A shop wants more cards? Tap More cards.", "Same card prints more copies of a card they have. New card makes new cards already linked to the shop. From stock links a printed card. Each one asks for your authenticator code."),
    step("o-deactivate", "Lost or stolen cards? Tap Deactivate.", "Works on any card in stock, so nobody can set it up."),
    step("o-deactivate-ok", "Confirm with Deactivate.", "The card goes On hold. Nothing else changes."),
    step("o-activate", "Tap Activate to bring it back.", "The card goes back In stock and can be set up again."),
    step("o-batches", "Batches lists every print run.", "Open one to download its print file, mark it in stock, or see its cards."),
    step("o-pages", "Live pages shows every shop page that's online.", "Each page shows its owner, 30-day traffic, cards and any problem, such as no working buttons. Tap Details to open that shop."),
    step("o-security", "Security: add a passkey, or sign out on every device.", "Use Sign out everywhere if you think someone else knows your password, then change it."),
    step("o-help", "Need a reminder? Open How to use at any time.", "Every page also has a Watch how this works link that jumps to the right step."),
  ];

  const activate = [
    step("o-stock", "First, the card's batch must be in stock.", "After printing, open the batch and tap Mark as in stock. There is no sale step."),
    step("c-scan", "The customer scans the card, or taps it with their phone, then taps Start setup.", "The page shows which card it is, so they know it's the right one."),
    step("c-signup", "They type their email, a password, their name, mobile number and shop name.", "The shop name stays empty for a personal page. Their name is used then."),
    step("c-consent", "They read what is collected and why, tick the box, and tap Send for approval.", "Without the tick the request can't be sent. Nothing goes live yet. The request comes to you."),
    step("c-waiting", "Their screen says Waiting for approval.", "They can close it. They'll get an email when you approve."),
    step("o-waiting", "You see them under Waiting for approval.", "Tap Users, or the shop's name, to open the request."),
    step("o-review", "Check the name, mobile number and email.", "Anyone holding a card in stock can send a request. Call the number if you're not sure it's really them."),
    step("o-approve", "Then tap Approve.", "The card ID, the time of the request, the device and how many requests the card has had are shown to help you spot anything odd."),
    step("o-code", "If asked, type the code from your authenticator app.", "It's asked once and then stays valid for 10 minutes."),
    step("o-approved", "Done on your side. The customer is emailed a 6-digit code.", "Only their inbox has the code, and it works only with their password."),
    step("c-email", "The customer opens the email with the code.", "The code works for 7 days."),
    step("c-signin", "They open Sign in and type their email and password.", "The same email and password they chose at set-up."),
    step("c-approval", "They type the 6-digit code. The card is now theirs for good.", "From now on, scanning the card can only ever open their page."),
    step("c-type", "They pick what the card opens: a menu, a business, a personal page or Gaadi Hatao.", "Then they choose a design and add their details."),
    step("c-publish", "They tap Publish.", "Their page is online at once."),
    step("o-active", "The card now shows under Active cards, with the shop's name.", "From here you can preview it, deactivate it or replace it."),
  ];

  const customer = [
    step("c-scan", "Scan the QR on your card, or tap it with your phone. Then tap Start setup.", "Check that the page says designtotap.in at the top."),
    step("c-signup", "Enter your email, a password, your name, mobile number and shop name.", "Use a long password of at least 15 characters. Leave the shop name empty for a personal page."),
    step("c-consent", "Read what we collect and why, tick the box, then tap Send for approval.", "The links open the Privacy Notice and Terms of Use. You can't send the request without agreeing."),
    step("c-waiting", "The shop checks your details and may call your number.", "There's nothing to do until their email arrives."),
    step("c-email", "When the shop approves, you get an email with a 6-digit code.", "Check your spam folder if you don't see it. The code works for 7 days."),
    step("c-signin", "Open Sign in and type your email and password.", "Use the email and password you chose at set-up."),
    step("c-approval", "Type the 6-digit code from the email and tap Verify and continue.", "Your card is now linked to your account for good."),
    step("c-type", "Pick what your card should open.", "QR Menu for a restaurant, Business for a shop, Personal for yourself, or Gaadi Hatao for your car."),
    step("c-template", "Pick a design, then tap Start editing.", "You can change the design any time."),
    step("c-editor", "Tap a section to edit it.", "Header, About, Buttons, Photos and more. Each one opens its own form."),
    step("c-details", "Fill in your details, for example your phone or WhatsApp number.", "Buttons without a link are hidden from visitors, so only working buttons show."),
    step("c-design", "Open Design to change colours and fonts.", "The preview updates as you go."),
    step("c-publish", "Tap Publish to put your page online.", "Changes you make later stay private until you publish again."),
    step("c-live", "Done. Anyone who scans or taps your card sees your page.", "There's nothing to install for them."),
    step("c-home", "Home shows your views, scans and clicks.", "Analytics has the details by day."),
    step("c-myqr", "My QR lets you download your QR or copy your page link.", "Share the link on WhatsApp or print the QR again."),
    step("c-forgot", "Forgot your password? Tap Forgot password? on the sign-in screen.", "We email you a link that works for 1 hour."),
    step("c-legal", "The Terms of Use and Privacy Notice are linked at the bottom of every page.", "The Privacy Notice says what we keep, why and for how long. To delete your account and data, ask from the Account page in your dashboard."),
  ];

  const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
  writeFileSync(path.join(MANIFESTS, "public.json"), json({ customer, login }));
  writeFileSync(path.join(MANIFESTS, "owner.json"), json({ dashboard, activate, login: [...login, signedIn] }));
}
