import { expect, test } from "@playwright/test";
import {
  Authenticator,
  fillCode,
  fixture,
  makePng,
  newContext,
  ownerSignIn,
  readPrintFile,
  stepUpIfAsked,
  uniqueEmail,
  userSignIn,
  waitForMail,
  type Ctx,
  type OwnerFixture,
} from "./support/helpers";

/**
 * The full card journey in the browser (plan.md E7), against the production build, PostgreSQL 19 and
 * captured email: owner signs in with TOTP → batch → print file (no card codes) → in stock → buyer
 * scans → sign-up with a required mobile number (no card code, no sale step) → sign-up limit → owner
 * checks the name, phone and email, then approve / reject / hold / release → emailed approval code →
 * first sign-in → onboarding → edit → publish → a second browser scans the QR and sees the page →
 * change / forgot / reset password → owner suspends → the buyer's next request is signed out.
 */

const PASSWORD = "harbour violet sparrow candle 77";
const NEW_PASSWORD = "lantern meadow copper ribbon 51";
const RESET_PASSWORD = "orchard pebble violin thunder 83";

test.describe.configure({ mode: "serial", timeout: 240_000 });

test.describe("card journey", () => {
  let owner: OwnerFixture;
  let auth: Authenticator;
  let ownerCtx: Ctx;
  const contexts: Ctx[] = [];
  let cards: { printedId: string; publicId: string }[] = [];
  const buyer = { email: uniqueEmail("buyer"), name: "Asha Verma", business: "Verma Sweet House" };
  let buyerCtx: Ctx;
  let slug = "";
  const ABOUT = "Fresh pedas and barfi made every morning in Kolkata.";

  test.beforeAll(async ({ browser }) => {
    owner = fixture<OwnerFixture>("owner");
    auth = new Authenticator(owner.totpSecret);
    ownerCtx = await newContext(browser);
    contexts.push(ownerCtx);
  });

  test.afterAll(async () => {
    for (const c of contexts) await c.context.close();
  });

  const open = async (browser: import("@playwright/test").Browser) => {
    const c = await newContext(browser);
    contexts.push(c);
    return c;
  };

  test("owner signs in, creates a batch, downloads the print file and puts the cards in stock", async () => {
    const { page } = ownerCtx;
    await ownerSignIn(page, owner, auth);

    await page.getByRole("button", { name: "Generate batch" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Batch name").fill("E2E launch");
    await dialog.getByLabel("How many codes").fill("4");
    await dialog.getByRole("button", { name: "Generate 4 codes" }).click();
    // Generating asks for the authenticator code once; the print file needs no code at all.
    expect(await stepUpIfAsked(page, auth, 10_000)).toBe(true);
    await expect(dialog.getByRole("heading", { name: "Batch ready" })).toBeVisible({ timeout: 60_000 });
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download print file" }).click();
    expect(await stepUpIfAsked(page, auth, 2_000)).toBe(false);
    const file = await download;
    await expect(dialog.getByText("Print file downloaded.")).toBeVisible();
    await dialog.getByRole("link", { name: "Open batch" }).click();
    await expect(page).toHaveURL(/\/ar-hq\/batches\/[0-9a-f-]{36}$/);
    const parsed = readPrintFile(await file.path());
    // Normal printed cards: ids and links, no card code.
    expect(parsed.header).toEqual(["Printed ID", "QR link", "NFC link"]);
    expect(parsed.names.some((n) => n.endsWith(".pdf"))).toBe(true);
    cards = parsed.cards;
    expect(cards).toHaveLength(4);

    // It can be downloaded again from the batch page.
    await expect(page.getByRole("button", { name: "Download again" })).toBeVisible();
    await expect(page.getByText(/scratch/i)).toHaveCount(0);
    // Printed cards arrive: the whole batch goes in stock. There is no Sell step.
    await page.getByRole("button", { name: "Mark 4 as in stock" }).click();
    await expect(page.getByText("Done. These cards are on the shelf.", { exact: false })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sell" })).toHaveCount(0);
  });

  test("a card in stock opens the sign-up form; the mobile number is required", async ({ browser }) => {
    const { page } = await open(browser);
    const card = cards[0]!;
    await page.goto(`/q/${card.publicId}`);
    await expect(page).toHaveURL(new RegExp(`/setup/${card.publicId}$`));
    // The buyer can watch how set-up works first.
    await page.getByRole("button", { name: "Watch how it works" }).click();
    const guide = page.getByRole("dialog", { name: "How to set up your card" });
    await expect(guide.getByText(/^Step 1 of \d+$/)).toBeVisible();
    await guide.getByRole("button", { name: "Close" }).click();
    await expect(guide).toBeHidden();
    await page.getByRole("button", { name: "Start setup" }).click();
    // Straight to the account form: no card code, no scratch panel.
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.getByLabel("Card code")).toHaveCount(0);
    await page.getByLabel("Email", { exact: true }).fill(uniqueEmail("nophone"));
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Type the password again").fill(PASSWORD);
    await page.getByLabel("Your name").fill("Ravi Kumar");
    // Consent is required: the button stays off until the box is ticked.
    await expect(page.getByRole("button", { name: "Send for approval" })).toBeDisabled();
    await page.getByLabel("I have read the Privacy Notice and agree to the Terms of Use.").check();
    await expect(page.getByRole("button", { name: "Send for approval" })).toBeEnabled();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await expect(page.locator("main [role=alert]")).toHaveText("Enter your 10-digit mobile number.");
    await page.getByLabel("Mobile number").fill("12345");
    await expect(page.getByRole("button", { name: "Send for approval" })).toBeEnabled();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await expect(page.locator("main [role=alert]")).toHaveText("Enter your 10-digit mobile number.");
  });

  test("the sign-up goes to the owner and the card waits", async ({ browser }) => {
    const { page } = await open(browser);
    const card = cards[1]!;
    await page.goto(`/q/${card.publicId}`);
    await page.getByRole("button", { name: "Start setup" }).click();

    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await page.getByLabel("Email", { exact: true }).fill(buyer.email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Type the password again").fill(PASSWORD);
    await page.getByLabel("Your name").fill(buyer.name);
    await page.getByLabel("Mobile number").fill("98765 43210");
    await page.getByLabel("Business name").fill(buyer.business);
    await page.getByLabel("I have read the Privacy Notice and agree to the Terms of Use.").check();
    await expect(page.getByRole("button", { name: "Send for approval" })).toBeEnabled();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await expect(page.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();

    // Another visitor scanning the same card sees "being set up", no form.
    await page.goto(`/q/${card.publicId}`);
    await expect(page.getByRole("heading", { name: "This card is being set up" })).toBeVisible();

    // Signing in before approval only shows the waiting state (no dashboard).
    await userSignIn(page, buyer.email, PASSWORD);
    await expect(page.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login$/);
  });

  /** Fills and sends the sign-up form on a card's set-up screen. */
  const signUpOn = async (page: import("@playwright/test").Page, publicId: string, details: { email: string; name: string; business: string }) => {
    await page.goto(`/q/${publicId}`);
    await page.getByRole("button", { name: "Start setup" }).click();
    await page.getByLabel("Email", { exact: true }).fill(details.email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Type the password again").fill(PASSWORD);
    await page.getByLabel("Your name").fill(details.name);
    await page.getByLabel("Mobile number").fill("91234 56789");
    await page.getByLabel("Business name").fill(details.business);
    await page.getByLabel("I have read the Privacy Notice and agree to the Terms of Use.").check();
    await expect(page.getByRole("button", { name: "Send for approval" })).toBeEnabled();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await expect(page.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();
  };

  test("three rejected sign-ups put a card on hold; the owner releases it", async ({ browser }) => {
    const buyerC = await open(browser);
    const card = cards[2]!;
    const { page } = ownerCtx;
    for (let i = 1; i <= 3; i++) {
      const email = uniqueEmail(`limit${i}`);
      await signUpOn(buyerC.page, card.publicId, { email, name: "Ravi Kumar", business: `Kumar Stores ${i}` });

      await page.goto("/ar-hq/users");
      const row = page.getByRole("listitem").filter({ hasText: email });
      await expect(row.getByText(`${i} of 3 on this card`)).toBeVisible();
      await row.getByRole("button", { name: "Reject" }).click();
      await expect(row).toBeHidden();
    }

    await buyerC.page.goto(`/q/${card.publicId}`);
    await expect(buyerC.page.getByRole("heading", { name: "On hold" })).toBeVisible();

    await page.goto("/ar-hq/codes");
    await page.getByRole("button", { name: /^On hold/ }).click();
    const row = page.getByRole("listitem").filter({ hasText: card.printedId });
    await row.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate" }).click();
    await expect(row).toBeHidden();

    await buyerC.page.goto(`/q/${card.publicId}`);
    await expect(buyerC.page.getByRole("heading", { name: "Set up your card." })).toBeVisible();
  });

  test("the owner can hold a suspicious sign-up", async ({ browser }) => {
    const buyerD = await open(browser);
    const card = cards[3]!;
    const email = uniqueEmail("fraud");
    await signUpOn(buyerD.page, card.publicId, { email, name: "Mohan Das", business: "Das Electricals" });

    const { page } = ownerCtx;
    await page.goto("/ar-hq/users");
    const row = page.getByRole("listitem").filter({ hasText: email });
    await row.getByRole("button", { name: "Hold card" }).click();
    await expect(row).toBeHidden();

    await buyerD.page.goto(`/q/${card.publicId}`);
    await expect(buyerD.page.getByRole("heading", { name: "On hold" })).toBeVisible();
  });

  test("approval emails a code; first sign-in binds the card and onboarding starts", async ({ browser }) => {
    const { page } = ownerCtx;
    const after = Date.now();
    await page.goto("/ar-hq/users");
    const row = page.getByRole("listitem").filter({ hasText: buyer.email });
    // What the owner checks before approving: name, mobile number (to call), email, card, requests.
    await expect(row.getByText(buyer.name, { exact: true })).toBeVisible();
    await expect(row.getByRole("link", { name: "+919876543210" })).toHaveAttribute("href", "tel:+919876543210");
    await expect(row.getByText(cards[1]!.printedId, { exact: false })).toBeVisible();
    await expect(row.getByText("1 of 3 on this card")).toBeVisible();
    await row.getByRole("button", { name: "Approve" }).click();
    await stepUpIfAsked(page, auth);
    const sent = page.getByRole("dialog", { name: "Approved" });
    await expect(sent).toBeVisible();
    await expect(sent).not.toContainText(/\b\d{6}\b/);
    await sent.getByRole("button", { name: "Done" }).click();

    const mail = await waitForMail(buyer.email, "approval_code", { after });
    const code = /\b(\d{6})\b/.exec(mail.text)?.[1];
    expect(code).toBeTruthy();

    const b = await open(browser);
    await userSignIn(b.page, buyer.email, PASSWORD);
    await expect(b.page.getByRole("heading", { name: "You're approved" })).toBeVisible();
    await fillCode(b.page, "Approval code", code!);
    await b.page.getByRole("button", { name: "Verify and continue" }).click();
    await expect(b.page).toHaveURL(/\/dashboard\/start$/);

    await b.page.getByRole("button", { name: "Business", exact: true }).click();
    await b.page.getByRole("button", { name: "Next" }).click();
    await b.page.getByRole("button", { name: "Start editing" }).click();
    await expect(b.page).toHaveURL(/\/dashboard\/editor$/);
    buyerCtx = b;
  });

  test("edit, publish, and a second phone scanning the QR sees the page", async ({ browser }) => {
    const { page } = buyerCtx;

    // AI pre-fill (no DeepSeek key in tests: the server answers with the deterministic pre-fill).
    await page.getByRole("tab", { name: /AI$/ }).click();
    await page.getByLabel("WhatsApp").fill("98765 43210");
    await page.getByRole("button", { name: /Build with AI/ }).click();
    await expect(page.getByRole("heading", { name: "What AI will add" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /Apply to my page/ }).click();

    // A logo: resized in the browser, uploaded, re-encoded and stored by the server.
    await page.getByRole("button", { name: /^Header/ }).click();
    await page.locator('input[type="file"]').first().setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: makePng(48) });
    await expect(page.getByAltText("Logo preview")).toHaveAttribute("src", /^\/media\/[0-9a-f-]{36}\.webp$/);
    await page.getByRole("button", { name: "All sections" }).click();

    await page.getByRole("button", { name: /^About/ }).click();
    await page.getByLabel("About", { exact: true }).fill(ABOUT);
    await page.getByRole("button", { name: /^Publish/ }).click();
    const live = page.getByRole("dialog", { name: "You're live." });
    await expect(live).toBeVisible();
    const href = await live.getByRole("link", { name: /View live page/ }).getAttribute("href");
    slug = href!.replace("/p/", "");
    expect(slug).toMatch(/^[a-z0-9-]+$/);

    const visitor = await open(browser);
    await visitor.page.goto(`/q/${cards[1]!.publicId}`);
    await expect(visitor.page).toHaveURL(new RegExp(`/p/${slug}$`));
    await expect(visitor.page.getByText(ABOUT)).toBeVisible();
    // Web buttons go through the counted redirect; the uploaded logo is served from /media.
    await expect(visitor.page.getByRole("link", { name: /Chat on WhatsApp/ })).toHaveAttribute("href", `/go/${slug}/ai0`);
    const logo = visitor.page.locator('img[alt$=" logo"]').first();
    await expect(logo).toHaveAttribute("src", /^\/media\/[0-9a-f-]{36}\.webp$/);
    expect(await logo.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(0);

    // The draft is never public: an unpublished edit doesn't show on the live page.
    await live.getByRole("button", { name: "Keep editing" }).click();
    await page.getByLabel("About", { exact: true }).fill(`${ABOUT} Draft only.`);
    await expect(page.getByText("Not published yet")).toBeVisible();
    await page.waitForTimeout(1500); // autosave
    await visitor.page.reload();
    await expect(visitor.page.getByText(ABOUT, { exact: true })).toBeVisible();
    await expect(visitor.page.getByText("Draft only.")).toHaveCount(0);
  });

  test("change password, then forgot and reset it", async ({ browser }) => {
    const { page } = buyerCtx;
    await page.goto("/dashboard/account");
    await page.getByRole("button", { name: "Change password" }).click();
    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByLabel("New password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Password changed. Other devices are signed out.")).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).last().click();
    await expect(page).toHaveURL(/\/login$/);

    // Another device signed in with the changed password, before the reset.
    const otherDevice = await open(browser);
    await userSignIn(otherDevice.page, buyer.email, NEW_PASSWORD);
    await expect(otherDevice.page).toHaveURL(/\/dashboard$/);

    const after = Date.now();
    await page.goto("/forgot-password");
    await page.getByLabel("Email", { exact: true }).fill(buyer.email);
    await expect(page.getByRole("button", { name: "Send reset link" })).toBeEnabled();
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

    const mail = await waitForMail(buyer.email, "reset_link", { after });
    const link = /https?:\/\/\S+\/reset-password\?token=[\w%-]+/.exec(mail.text)?.[0];
    expect(link).toBeTruthy();
    await page.goto(link!);
    await expect(page).toHaveURL(/\/reset-password$/); // the token left the address bar
    await page.getByLabel("New password").fill(RESET_PASSWORD);
    await page.getByLabel("Type it again").fill(RESET_PASSWORD);
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByRole("heading", { name: "Password changed" })).toBeVisible();

    // The device signed in before the reset is signed out.
    await otherDevice.page.goto("/dashboard/editor");
    await expect(otherDevice.page).toHaveURL(/\/login$/);

    // The link works once.
    await page.goto(link!);
    await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible();

    await userSignIn(page, buyer.email, NEW_PASSWORD);
    await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
    await userSignIn(page, buyer.email, RESET_PASSWORD);
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("the owner suspends the account and the buyer is signed out", async ({ browser }) => {
    const { page } = ownerCtx;
    await page.goto("/ar-hq/users");
    await page.getByRole("button", { name: /^Active/ }).click();
    const row = page.getByRole("listitem").filter({ hasText: buyer.email });
    await row.getByRole("button", { name: "Deactivate" }).click();
    await expect(row).toBeHidden();

    await buyerCtx.page.goto("/dashboard/editor");
    await expect(buyerCtx.page).toHaveURL(/\/login$/);

    const visitor = await open(browser);
    await visitor.page.goto(`/p/${slug}`);
    await expect(visitor.page.getByRole("heading", { name: "This page is no longer active." })).toBeVisible();
    await visitor.page.goto(`/q/${cards[1]!.publicId}`);
    await expect(visitor.page.getByRole("heading", { name: "No longer active" })).toBeVisible();
  });

  test("no page broke the Content Security Policy", async () => {
    const errors = contexts.flatMap((c) => c.cspErrors);
    expect(errors).toEqual([]);
  });
});
