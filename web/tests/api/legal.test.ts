import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { NOTICE_VERSION } from "@/lib/legal";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { accounts, auditLog, claims, deletionRequests, media, pageReviews, profiles, qrCodes, retiredSlugs, scanEvents, sessions, users } from "@/server/db/schema";
import { slugHash, uniqueSlug } from "@/server/profiles/slug";
import { cardRow, makeCard, makeProfile, scan, sendSignup, signedInOwner, stepUp } from "../support/cards";
import { makeUserAccount, uniqueEmail } from "../support/fixtures";
import { Client } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { waitForMail } from "../support/mailbox";

/**
 * Legal pages, consent and deletion (FEAT-004): /terms and /privacy name every processor, the Data
 * Protection Board and the real cookies, with no placeholder text; card sign-up needs consent and
 * records its version; a shop can ask for deletion; only the owner, with step-up and an open request,
 * can erase, after which its cards never open a page again.
 */

afterAll(async () => {
  await stopBoss();
});

/** The page's visible text: scripts and tags removed. */
async function pageText(path: string) {
  const res = await fetch(`${new Client().base}${path}`);
  const html = await res.text();
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  return { status: res.status, text };
}

async function signedInUser(user: { email: string; password: string }) {
  const client = new Client();
  expect((await client.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);
  return client;
}

describe("legal pages", () => {
  it("/terms and /privacy render with the processors, the Board and the cookies, and no placeholders", async () => {
    const privacy = await pageText("/privacy");
    expect(privacy.status).toBe(200);
    for (const word of ["Hostinger", "Resend", "Cloudflare Turnstile", "Cloudflare R2", "DeepSeek", "Data Protection Board", "90 days"]) {
      expect(privacy.text, word).toContain(word);
    }
    for (const cookie of ["__Secure-dtt.session_token", "__Host-dtt_pv", "dtt_src", "dtt_uk", "dtt_pg", "__Secure-dtt.two_factor", "__Secure-dtt.better-auth-passkey"]) {
      expect(privacy.text, cookie).toContain(cookie);
    }
    expect(privacy.text).toContain("Cookies");
    const terms = await pageText("/terms");
    expect(terms.status).toBe(200);
    expect(terms.text).toContain("Terms of Use");
    expect(terms.text).toContain("laws of India");
    for (const page of [privacy.text, terms.text]) {
      expect(page).not.toMatch(/TBD|TODO|placeholder|lorem|\bnull\b|undefined/i);
      expect(page).not.toContain("[");
    }
    // Empty legal facts render nothing: no label without its value.
    expect(terms.text).not.toMatch(/courts at\s*(have|\.)/i);
    expect(privacy.text).not.toContain("Desintotap is run by");
  });

  it("/pricing, /refunds and /contact render with the rules the law sets; /shipping is 404 while delivery is off", async () => {
    const pages = {
      "/pricing": ["Pricing", "Cancellation and refunds", "Contact us"],
      "/refunds": ["Cancellation and refunds", "we pay you the same amount", "defective or deficient", "within a reasonable time"],
      "/contact": ["Contact us", "within 48 hours", "within one month", "National Consumer Helpline", "1915", "8800001915", "e-jagriti.gov.in", "Data Protection Board"],
    };
    for (const [path, words] of Object.entries(pages)) {
      const page = await pageText(path);
      expect(page.status, path).toBe(200);
      for (const word of words) expect(page.text, `${path}: ${word}`).toContain(word);
      expect(page.text, path).not.toMatch(/TBD|TODO|placeholder|lorem|\bnull\b|undefined|NaN|₹/i);
      // No price, GST line or client timeline while the facts are empty (the 90 days on /contact is the DPDP limit).
      expect(page.text, path).not.toMatch(/GSTIN|One-time payment|Every (month|year)/);
      if (path !== "/contact") expect(page.text, path).not.toMatch(/\d+ days?\b/);
    }
    const terms = await pageText("/terms");
    for (const word of ["What you buy", "Price and payment", "Liability", "Consumer Protection Act, 2019", "National Consumer Helpline"]) expect(terms.text, word).toContain(word);
    expect(terms.text).not.toContain("Shipping and delivery");
    expect((await pageText("/privacy")).text).not.toContain("When you buy a card");
    expect((await pageText("/shipping")).status).toBe(404);
  });
});

describe("consent at card sign-up", () => {
  it("refuses a sign-up without consent, and stores the notice version for a new account", async () => {
    const card = await makeCard("in_stock");
    const email = uniqueEmail("consent");
    for (const consent of [undefined, false]) {
      const res = await sendSignup(new Client(), card.publicId, email, { consent });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Please read and accept the Privacy Notice and Terms to continue." });
    }
    expect((await sendSignup(new Client(), card.publicId, email, { consent: "yes" })).status).toBe(400);
    expect((await cardRow(card.publicId)).status).toBe("in_stock");

    const ok = await sendSignup(new Client(), card.publicId, email);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });
    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.email, email)));
    expect(user!.consentVersion).toBe(NOTICE_VERSION);
    expect(user!.consentedAt).toBeInstanceOf(Date);
  });

  it("an email that already has an account still gets the same answer, and that account isn't changed", async () => {
    const existing = await makeUserAccount("active");
    const card = await makeCard("in_stock");
    const res = await sendSignup(new Client(), card.publicId, existing.email);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, existing.id)));
    expect(user!.consentVersion).toBeNull();
  });
});

describe("deletion request and erasure", () => {
  it("a shop's deletion request is recorded once and shows as requested", async () => {
    const shop = await makeUserAccount("active");
    expect((await new Client().get("/api/me/deletion-request")).status).toBe(401);
    const client = await signedInUser(shop);
    expect((await client.get("/api/me/deletion-request")).body).toEqual({ open: false, createdAt: null });
    expect((await client.post("/api/me/deletion-request", { reason: "x".repeat(501) })).status).toBe(400);
    expect((await client.post("/api/me/deletion-request", { other: 1 })).status).toBe(400);
    const first = await client.post<{ open: boolean; createdAt: string }>("/api/me/deletion-request", { reason: "Closing the shop" });
    expect(first.status).toBe(200);
    expect(first.body.open).toBe(true);
    const second = await client.post<{ open: boolean; createdAt: string }>("/api/me/deletion-request", {});
    expect(second.body).toEqual(first.body);
    expect((await client.get("/api/me/deletion-request")).body).toEqual(first.body);
    const rows = await withSystem((tx) => tx.select().from(deletionRequests).where(eq(deletionRequests.userId, shop.id)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "open", reason: "Closing the shop" });
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(and(eq(auditLog.action, "account.deletion_request"), eq(auditLog.target, `user:${shop.id}`))));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0]!.meta)).not.toContain("Closing");
  });

  describe("erase", () => {
    it("is owner only (404), needs step-up (403) and an open request (409)", async () => {
      const shop = await makeUserAccount("active");
      const userClient = await signedInUser(shop);
      for (const client of [new Client(), userClient]) {
        expect((await client.post(`/api/owner/users/${shop.id}/erase`, { confirm: "ERASE" })).status).toBe(404);
      }
      const session = await signedInOwner();
      const noStepUp = await session.client.post(`/api/owner/users/${shop.id}/erase`, { confirm: "ERASE" });
      expect(noStepUp.status).toBe(403);
      expect(noStepUp.body).toMatchObject({ code: "step_up_required" });
      await stepUp(session);
      const noRequest = await session.client.post(`/api/owner/users/${shop.id}/erase`, { confirm: "ERASE" });
      expect(noRequest.status).toBe(409);
      expect(noRequest.body).toEqual({ error: "This account hasn't asked to be deleted." });
      expect((await session.client.post(`/api/owner/users/${shop.id}/erase`, { confirm: "erase" })).status).toBe(400);
      expect((await session.client.post(`/api/owner/users/${shop.id}/erase`, {})).status).toBe(400);
      expect((await session.client.post(`/api/owner/users/${randomUUID()}/erase`, { confirm: "ERASE" })).status).toBe(404);
      expect((await session.client.post(`/api/owner/users/${session.owner.id}/erase`, { confirm: "ERASE" })).status).toBe(404);
      // Nothing changed.
      expect((await cardRow(shop.publicId)).status).toBe("active");
    });

    it("retires every card, deletes the page and the data, anonymises the account and emails the old address", async () => {
      const shop = await makeUserAccount("active", { phone: "+919812345678" });
      const profile = await makeProfile({ id: shop.id, cardId: shop.cardId, businessName: shop.businessName });
      // A second card of the same shop, switched off.
      const second = await makeCard("suspended", { accountId: shop.id });
      await withSystem((tx) => tx.update(qrCodes).set({ switchedOffAt: new Date() }).where(eq(qrCodes.id, second.id)));
      expect((await scan(`/q/${shop.publicId}`)).location).toMatch(new RegExp(`/p/${profile.slug}$`));
      const [image] = await withSystem((tx) => tx.insert(media).values({ userId: shop.id, kind: "dish", bytes: 10, width: 1, height: 1 }).returning());
      // A dish photo is two files: the image and its 320 px copy.
      const mediaDir = inject("stack").env.MEDIA_DIR!;
      const files = [`${image!.id}.webp`, `${image!.id}-320.webp`].map((name) => path.join(mediaDir, name));
      mkdirSync(mediaDir, { recursive: true });
      for (const file of files) writeFileSync(file, "x");
      // A star rating with the visitor's feedback note.
      await withSystem((tx) => tx.insert(pageReviews).values({ profileId: profile.id, userId: shop.id, stars: 2, message: "The tea was cold", visitorHash: Buffer.alloc(32, 7) }));

      const client = await signedInUser(shop);
      expect((await client.post("/api/me/deletion-request", {})).status).toBe(200);

      const owner = await signedInOwner();
      await stepUp(owner);
      const detailBefore = await owner.client.get<{ account: { deletion: { requestedAt: string } | null } }>(`/api/owner/users/${shop.id}`);
      expect(detailBefore.body.account.deletion?.requestedAt).toBeTruthy();

      const started = Date.now();
      const res = await owner.client.post<{ ok: true; cards: string[] }>(`/api/owner/users/${shop.id}/erase`, { confirm: "ERASE" });
      expect(res.status).toBe(200);
      expect(res.body.cards.sort()).toEqual([shop.publicId, second.publicId].sort());

      // Cards: retired for good, scans go to the "no longer opens a page" screen.
      for (const id of [shop.publicId, second.publicId]) {
        const card = await cardRow(id);
        expect(card.status).toBe("retired");
        expect(card.accountId).toBe(shop.id);
        expect(card.switchedOffAt).toBeNull();
        const scanned = await scan(`/q/${id}`);
        expect(scanned.status).toBe(302);
        expect(scanned.location).toMatch(new RegExp(`/setup/${id}$`));
      }
      expect((await fetch(`${new Client().base}/p/${profile.slug}`, { redirect: "manual" })).status).toBe(404);

      // The account: anonymised, signed out everywhere, password gone.
      const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, shop.id)));
      expect(user).toMatchObject({ name: "Erased account", email: `erased-${shop.id}@erased.invalid`, phone: null, businessName: null, kind: null, status: "rejected" });
      expect(user!.erasedAt).toBeInstanceOf(Date);
      expect((await client.get("/api/me")).status).toBe(401);
      const signIn = await new Client().post("/api/auth/sign-in/account", { email: shop.email, password: shop.password });
      expect(signIn.body).toEqual({ error: "Email or password is incorrect." });
      await withSystem(async (tx) => {
        expect(await tx.select().from(claims).where(eq(claims.userId, shop.id))).toEqual([]);
        expect(await tx.select().from(profiles).where(eq(profiles.userId, shop.id))).toEqual([]);
        expect(await tx.select().from(media).where(eq(media.id, image!.id))).toEqual([]);
        for (const file of files) expect(existsSync(file), file).toBe(false);
        expect(await tx.select().from(scanEvents).where(eq(scanEvents.userId, shop.id))).toEqual([]);
        expect(await tx.select().from(pageReviews).where(eq(pageReviews.userId, shop.id))).toEqual([]);
        expect(await tx.select().from(accounts).where(eq(accounts.userId, shop.id))).toEqual([]);
        expect(await tx.select().from(sessions).where(eq(sessions.userId, shop.id))).toEqual([]);
        const [request] = await tx.select().from(deletionRequests).where(eq(deletionRequests.userId, shop.id));
        expect(request).toMatchObject({ status: "done", reason: null, handledBy: owner.owner.id });
        const [entry] = await tx.select().from(auditLog).where(and(eq(auditLog.action, "user.erase"), eq(auditLog.target, `user:${shop.id}`)));
        expect((entry!.meta as { cards: string[] }).cards.sort()).toEqual([shop.publicId, second.publicId].sort());
      });

      // The page address stays reserved (only a keyed hash), so a new shop with the same name gets another one.
      await withSystem(async (tx) => {
        const kept = await tx.select().from(retiredSlugs).where(eq(retiredSlugs.slugHash, slugHash(profile.slug)));
        expect(kept).toHaveLength(1);
        const next = await uniqueSlug(tx, profile.slug);
        expect(next).not.toBe(profile.slug);
        expect(next.startsWith(`${profile.slug}-`)).toBe(true);
      });

      // Users and the details page say Erased; a second erase is refused.
      const list = await owner.client.get<{ users: { id: string; erasedAt: string | null; deletion: unknown }[] }>(`/api/owner/users?status=rejected&q=${encodeURIComponent("Erased account")}`);
      expect(list.body.users.find((u) => u.id === shop.id)).toMatchObject({ deletion: null });
      expect(list.body.users.find((u) => u.id === shop.id)?.erasedAt).toBeTruthy();
      expect((await owner.client.post(`/api/owner/users/${shop.id}/erase`, { confirm: "ERASE" })).status).toBe(409);

      const mail = await waitForMail(shop.email, "account_erased", { after: started });
      expect(mail.text).not.toContain(shop.businessName);
      expect(mail.text).not.toContain(shop.name);
      await expectNoLeaks([shop.email, shop.password]);
    });
  });
});
