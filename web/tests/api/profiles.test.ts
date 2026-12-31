import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { starterProfile } from "@/lib/profiles";
import type { Profile } from "@/lib/types";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { auditLog, media, profiles, qrCodes, users } from "@/server/db/schema";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";
import { scan, signedInOwner } from "../support/cards";
import { Client } from "../support/http";
import { onboard, pageUser, publish, publishedPage, saveDraft, visit, waitForPage, type ProfileState } from "../support/pages";
import { WEB_DIR } from "../support/pg-admin";
import { startExtraServer } from "../support/stack";

/**
 * Phase D, profiles (plan section 11.1, section 15 rows "Read another user's profile", "/p before/after
 * Publish on another device within 5 s", "Publish with another user's media / suspended", cross-site).
 */

afterAll(async () => {
  await stopBoss();
});

const profileRow = async (id: string) => (await withSystem((tx) => tx.select().from(profiles).where(eq(profiles.id, id))))[0]!;

describe("GET /api/me", () => {
  it("returns the session user's account, without demo-only fields", async () => {
    const page = await pageUser();
    const res = await page.client.get<Record<string, unknown>>("/api/me");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      email: page.user.email,
      ownerName: page.user.name,
      businessName: page.user.businessName,
      businessSlug: page.slug,
      qrId: page.user.publicId,
      status: "approved",
      source: "request",
    });
    for (const key of ["password", "activation", "reset", "sessionVersion", "claimQrId", "id"]) expect(res.body).not.toHaveProperty(key);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 401 to visitors without a session", async () => {
    expect((await new Client().get("/api/me")).status).toBe(401);
    expect((await new Client().get("/api/me/profile")).status).toBe(401);
    expect((await new Client().post("/api/me/publish")).status).toBe(401);
  });
});

describe("onboarding, draft and reset-kind", () => {
  it("starts with no type, refuses drafts until a type is chosen, then gives the starter page", async () => {
    const page = await pageUser();
    const first = await page.client.get<ProfileState>("/api/me/profile");
    expect(first.body).toEqual({ draft: null, publishedAt: null, hasUnpublishedChanges: true, slug: page.slug });

    const early = await saveDraft(page, { ...starterProfile("business", page.user.businessName), slug: page.slug });
    expect(early.status).toBe(409);
    expect((await saveDraft(page, { kind: "business" } as Profile)).status).toBe(400);

    expect((await page.client.post("/api/me/onboarding", { kind: "business", presetId: "m-classic" })).status).toBe(400);
    expect((await page.client.post("/api/me/onboarding", { kind: "shop" })).status).toBe(400);
    const started = await page.client.post<ProfileState>("/api/me/onboarding", { kind: "business", presetId: "b-grid" });
    expect(started.status).toBe(200);
    expect(started.body.draft).toMatchObject({ kind: "business", name: page.user.businessName, slug: page.slug, preset: "b-grid", template: "hero-grid" });
    expect(started.body.draft!.links.every((l) => l.url === "")).toBe(true);
    expect((await page.client.post("/api/me/onboarding", { kind: "menu" })).status).toBe(409);

    const [user] = await withSystem((tx) => tx.select({ kind: users.kind }).from(users).where(eq(users.id, page.user.id)));
    expect(user!.kind).toBe("business");
  });

  it("QR Menu onboarding keeps the chosen menu mode", async () => {
    const page = await pageUser();
    const res = await page.client.post<ProfileState>("/api/me/onboarding", { kind: "menu", menuMode: "dishes", presetId: "m-cafe" });
    expect(res.status).toBe(200);
    expect(res.body.draft).toMatchObject({ kind: "menu", menuMode: "dishes", menuPages: [], template: "menu-cards" });
  });

  it("saves only valid drafts with the server's slug, and only moves draft_updated_at on a real change", async () => {
    const page = await pageUser();
    const draft = await onboard(page);
    const saved = await saveDraft(page, { ...draft, name: "Mehra Sweets & Namkeen", slug: "someone-else" });
    expect(saved.status).toBe(200);
    const stored = await profileRow(page.profileId);
    expect(stored.draft).toMatchObject({ name: "Mehra Sweets & Namkeen", slug: page.slug });
    const before = stored.draftUpdatedAt!;
    await new Promise((r) => setTimeout(r, 20));
    expect((await saveDraft(page, stored.draft!)).status).toBe(200);
    expect((await profileRow(page.profileId)).draftUpdatedAt!.getTime()).toBe(before.getTime());

    const refused: [string, Profile][] = [
      ["unknown field", { ...draft, html: "<b>x</b>" } as unknown as Profile],
      ["data URL image", { ...draft, logoUrl: "data:image/png;base64,iVBORw0KGgo=" }],
      ["outside image URL", { ...draft, logoUrl: "https://evil.example/logo.webp" }],
      ["script link", { ...draft, links: [{ id: "l1", kind: "website", label: "x", url: "javascript:alert(1)" }] }],
      ["other page type", { ...draft, kind: "menu" }],
      ["unknown image id", { ...draft, logoUrl: `/media/${randomUUID()}.webp` }],
    ];
    for (const [what, bad] of refused) expect((await saveDraft(page, bad)).status, what).toBe(400);
    expect((await profileRow(page.profileId)).draft!.name).toBe("Mehra Sweets & Namkeen");
  });

  it("answers an autosave with only the save state, even for a ~100 KB menu (review #4)", async () => {
    const page = await pageUser();
    const first = await onboard(page, "menu");
    const menu = Array.from({ length: 10 }, (_, c) => ({
      id: `c${c}`,
      title: `Category ${c}`,
      items: Array.from({ length: 60 }, (_, i) => ({
        id: `d${c}-${i}`,
        name: `Dish ${c}-${i} `.padEnd(40, "x"),
        price: "120",
        desc: `Slow-cooked ${c}-${i} `.padEnd(80, "y"),
      })),
    }));
    const draft: Profile = { ...first, menuMode: "dishes", menu };
    const draftBytes = JSON.stringify({ draft }).length;
    expect(draftBytes).toBeGreaterThan(90_000);

    const saved = await saveDraft(page, draft);
    const bytes = JSON.stringify(saved.body).length;
    console.log(`[evidence] PUT /api/me/profile: ${draftBytes} byte request -> ${bytes} byte answer (content-length ${saved.headers.get("content-length")})`);
    expect(saved.status).toBe(200);
    expect(Object.keys(saved.body).sort()).toEqual(["hasUnpublishedChanges", "publishedAt", "slug"]);
    expect(bytes).toBeLessThan(200);
    expect(saved.body).toEqual({ publishedAt: null, hasUnpublishedChanges: true, slug: page.slug });
    expect((await profileRow(page.profileId)).draft!.menu).toHaveLength(10);

    expect((await publish(page)).status).toBe(200);
    const changed = await saveDraft(page, { ...draft, name: "Changed After Publish" });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ publishedAt: expect.any(String), hasUnpublishedChanges: true, slug: page.slug });
    const back = await saveDraft(page, draft);
    expect(back.status).toBe(200);
    expect(back.body.hasUnpublishedChanges).toBe(false);
    // GET still returns the whole draft for the editor.
    const state = await page.client.get<ProfileState>("/api/me/profile");
    expect(state.body.draft!.menu).toHaveLength(10);
    expect(state.body.hasUnpublishedChanges).toBe(false);
  });

  it("limits draft saves to 60 a minute per user", async () => {
    const page = await pageUser();
    const draft = await onboard(page);
    const results = [];
    for (let i = 0; i < 61; i++) results.push((await saveDraft(page, { ...draft, tagline: `Fresh ${i}` })).status);
    expect(results.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(results[60]).toBe(429);
  });

  it("reset-kind needs confirm: true, clears the type and draft, keeps the live page", async () => {
    const page = await publishedPage("business", { name: "Live Before Reset" });
    expect((await page.client.post("/api/me/reset-kind", {})).status).toBe(400);
    const res = await page.client.post<ProfileState>("/api/me/reset-kind", { confirm: true });
    expect(res.status).toBe(200);
    expect(res.body.draft).toBeNull();
    expect(res.body.hasUnpublishedChanges).toBe(false);
    expect((await visit(page.slug)).html).toContain("Live Before Reset");
    const again = await page.client.post<ProfileState>("/api/me/onboarding", { kind: "vehicle" });
    expect(again.status).toBe(200);
    expect(again.body.draft!.kind).toBe("vehicle");
  });

  it("refuses cross-site writes (Origin check)", async () => {
    const page = await pageUser();
    const draft = await onboard(page);
    for (const origin of ["https://evil.example", "null"]) {
      expect((await page.client.request("PUT", "/api/me/profile", { body: { draft }, origin })).status).toBe(403);
      expect((await page.client.post("/api/me/publish", {}, { origin })).status).toBe(403);
      expect((await page.client.post("/api/me/onboarding", { kind: "menu" }, { origin })).status).toBe(403);
    }
  });
});

describe("publish and the live page (section 11.1)", () => {
  it("/p shows only the published version; a publish shows on another client within 5 s, also through /q", async () => {
    const page = await pageUser();
    const draft = await onboard(page);
    expect((await saveDraft(page, { ...draft, name: "First Version Sweets" })).status).toBe(200);

    // Before the first publish: nothing live, and the draft never leaks into /p.
    const none = await visit(page.slug);
    expect(none.status).toBe(404);
    // notFound() during a dynamic render: 404, and Next renders the segment's not-found screen from the payload.
    expect(none.html).toContain("It may not be published yet.");
    expect(none.html).not.toContain("First Version Sweets");
    expect((await scan(`/q/${page.user.publicId}`)).location).toMatch(/\/setup\//);

    const first = await publish(page);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, slug: page.slug, publishedVersion: 1 });
    expect(await waitForPage(page.slug, "First Version Sweets")).toBeLessThan(5_000);
    const viaQr = await scan(`/q/${page.user.publicId}`);
    expect(viaQr.status).toBe(302);
    expect(viaQr.location).toBe(`${new URL(page.client.base).origin}/p/${page.slug}`);

    // A saved but unpublished draft is never visible.
    expect((await saveDraft(page, { ...draft, name: "Secret Draft Name" })).status).toBe(200);
    const state = await page.client.get<ProfileState>("/api/me/profile");
    expect(state.body.hasUnpublishedChanges).toBe(true);
    for (let i = 0; i < 2; i++) {
      const live = await visit(page.slug);
      expect(live.html).toContain("First Version Sweets");
      expect(live.html).not.toContain("Secret Draft Name");
    }

    const second = await publish(page);
    expect(second.body.publishedVersion).toBe(2);
    const ms = await waitForPage(page.slug, "Secret Draft Name");
    expect(ms).toBeLessThan(5_000);
    expect((await visit(page.slug)).html).not.toContain("First Version Sweets");
    expect((await page.client.get<ProfileState>("/api/me/profile")).body.hasUnpublishedChanges).toBe(false);

    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `profile:${page.profileId}`)));
    expect(audits.filter((a) => a.action === "profile.publish")).toHaveLength(2);
  });

  it("limits publishes to 10 a minute and 200 a day per user (each one writes an audit row)", async () => {
    const page = await pageUser();
    await onboard(page);
    const results = [];
    for (let i = 0; i < 11; i++) results.push(await publish(page));
    expect(results.slice(0, 10).map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(results[10]!.status).toBe(429);
    expect(Number(results[10]!.headers.get("retry-after"))).toBeGreaterThan(0);
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `profile:${page.profileId}`)));
    expect(audits.filter((a) => a.action === "profile.publish")).toHaveLength(10);

    const other = await pageUser();
    await onboard(other);
    await limiter("publish_user_day", LIMITS.publish.perUserDay).penalty(other.user.id, LIMITS.publish.perUserDay.points);
    expect((await publish(other)).status).toBe(429);
  });

  it("sends only the active menu mode to visitors", async () => {
    const page = await pageUser();
    const draft = await onboard(page, "menu", "m-classic");
    const dishes = [{ id: "c1", title: "Chaat", items: [{ id: "i1", name: "Visible Dish Name", price: "₹80" }] }];
    expect((await saveDraft(page, { ...draft, menuMode: "dishes", menuPages: [{ id: "mp1", label: "Hidden Page Label" }], menu: dishes })).status).toBe(200);
    expect((await publish(page)).status).toBe(200);
    const html = (await visit(page.slug)).html;
    expect(html).toContain("Visible Dish Name");
    expect(html).not.toContain("Hidden Page Label");
  });

  it("IDOR: a user only ever reads and changes their own page (no ids are taken from the request)", async () => {
    const a = await publishedPage("business", { name: "Alpha Owner Page" });
    const b = await pageUser();
    await onboard(b);
    const mine = await b.client.get<ProfileState>("/api/me/profile");
    expect(mine.body.slug).toBe(b.slug);
    expect(JSON.stringify(mine.body)).not.toContain("Alpha Owner Page");
    // Query parameters and body ids are ignored or refused, never used for ownership.
    expect((await b.client.get(`/api/me/profile?userId=${a.user.id}`)).body).toMatchObject({ slug: b.slug });
    expect((await b.client.request("PUT", "/api/me/profile", { body: { draft: a.draft, userId: a.user.id } })).status).toBe(400);
    expect((await b.client.get(`/api/me/analytics?userId=${a.user.id}`)).status).toBe(400);
    expect((await profileRow(a.profileId)).draft!.name).toBe("Alpha Owner Page");
  });

  it("refuses another user's image on save and on publish, and nothing changes", async () => {
    const a = await pageUser();
    const b = await pageUser();
    const draftB = await onboard(b);
    const [row] = await withSystem((tx) => tx.insert(media).values({ userId: a.user.id, kind: "logo", bytes: 100, width: 10, height: 10 }).returning());
    const foreign = `/media/${row!.id}.webp`;
    expect((await saveDraft(b, { ...draftB, logoUrl: foreign })).status).toBe(400);

    // Even if the draft got the id some other way, publish re-checks it.
    expect((await saveDraft(b, { ...draftB, name: "Bravo Published" })).status).toBe(200);
    expect((await publish(b)).status).toBe(200);
    await withSystem((tx) => tx.update(profiles).set({ draft: { ...draftB, slug: b.slug, logoUrl: foreign, name: "Bravo Sneaky" } }).where(eq(profiles.id, b.profileId)));
    const res = await publish(b);
    expect(res.status).toBe(400);
    const after = await profileRow(b.profileId);
    expect(after.published!.name).toBe("Bravo Published");
    expect(after.publishedVersion).toBe(1);
  });

  it("refuses to publish when the card is not active, and nothing changes", async () => {
    const page = await publishedPage("business", { name: "Card Paused Shop" });
    await withSystem((tx) => tx.update(qrCodes).set({ status: "suspended" }).where(eq(qrCodes.id, page.user.cardId)));
    expect((await saveDraft(page, { ...page.draft, name: "Should Not Go Live" })).status).toBe(200);
    const res = await publish(page);
    expect(res.status).toBe(409);
    const row = await profileRow(page.profileId);
    expect(row.published!.name).toBe("Card Paused Shop");
    expect(row.publishedVersion).toBe(1);
  });

  it("a suspended account loses its session, can't publish, and its page shows 'no longer active' at once", async () => {
    const page = await publishedPage("business", { name: "Soon Suspended Shop" });
    expect((await visit(page.slug)).html).toContain("Soon Suspended Shop");
    const owner = await signedInOwner();
    expect((await owner.client.post(`/api/owner/users/${page.user.id}/suspend`)).status).toBe(200);

    expect((await publish(page)).status).toBe(401);
    const live = await visit(page.slug);
    expect(live.html).toContain("This page is no longer active.");
    expect(live.html).not.toContain("Soon Suspended Shop");
    expect((await scan(`/q/${page.user.publicId}`)).location).toMatch(/\/setup\//);

    expect((await owner.client.post(`/api/owner/users/${page.user.id}/reactivate`)).status).toBe(200);
    expect(await waitForPage(page.slug, "Soon Suspended Shop")).toBeLessThan(5_000);
  });

  it("unknown and malformed slugs get the 'not available' page with 404", async () => {
    for (const slug of ["no-such-page-here", "UPPER", "a".repeat(61)]) {
      const res = await visit(slug);
      expect(res.status).toBe(404);
    }
  });
});

describe("the /p page cache (memory only, misses never stored)", () => {
  const fetchCacheDir = path.join(WEB_DIR, ".next", "cache", "fetch-cache");
  const diskEntries = () => (existsSync(fetchCacheDir) ? readdirSync(fetchCacheDir, { recursive: true }).length : 0);
  // Cache writes finish after the response is sent.
  const settle = () => new Promise((r) => setTimeout(r, 500));

  it(
    "a restarted web process shows the current state, never a copy cached before the restart",
    async () => {
      const entriesBefore = diskEntries();
      // Cached as live by the running server, then suspended.
      const suspended = await publishedPage("business", { name: "Cached Then Suspended" });
      expect((await visit(suspended.slug)).html).toContain("Cached Then Suspended");
      // Visited before its first publish (404), then published.
      const late = await pageUser();
      const draft = await onboard(late);
      expect((await saveDraft(late, { ...draft, name: "Published After A Visit" })).status).toBe(200);
      expect((await visit(late.slug)).status).toBe(404);
      expect((await publish(late)).status).toBe(200);
      const owner = await signedInOwner();
      expect((await owner.client.post(`/api/owner/users/${suspended.user.id}/suspend`)).status).toBe(200);
      await settle();

      const restarted = await startExtraServer(inject("stack"), 3101);
      try {
        const gone = await visit(suspended.slug, restarted.baseUrl);
        expect(gone.html).toContain("This page is no longer active.");
        expect(gone.html).not.toContain("Cached Then Suspended");
        const live = await visit(late.slug, restarted.baseUrl);
        expect(live.status).toBe(200);
        expect(live.html).toContain("Published After A Visit");
      } finally {
        restarted.stop();
      }
      await settle();
      expect(diskEntries()).toBe(entriesBefore);
    },
    120_000,
  );

  it("a slug without a published page is not cached, so random slugs can't fill the cache", async () => {
    const entriesBefore = diskEntries();
    for (let i = 0; i < 25; i++) expect((await visit(`no-page-${randomUUID().slice(0, 8)}`)).status).toBe(404);

    // Published behind the app's back (no revalidateTag): only an uncached miss shows it at once.
    const page = await pageUser();
    const draft = await onboard(page);
    expect((await visit(page.slug)).status).toBe(404);
    await withSystem((tx) =>
      tx.update(profiles).set({ published: { ...draft, name: "Straight From The Database" }, publishedAt: new Date(), publishedVersion: 1 }).where(eq(profiles.id, page.profileId)),
    );
    const live = await visit(page.slug);
    expect(live.status).toBe(200);
    expect(live.html).toContain("Straight From The Database");
    await settle();
    expect(diskEntries()).toBe(entriesBefore);
  });
});
