import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { ReviewsPage } from "@/lib/reviews";
import type { Profile } from "@/lib/types";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { pageReviews } from "@/server/db/schema";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";
import { purgeReviews } from "@/server/reviews/purge";
import { signedInOwner } from "../support/cards";
import { Client, freshIp } from "../support/http";
import { BROWSER_UA, onboard, pageUser, publish, publishedPage, saveDraft, WHATSAPP_UA } from "../support/pages";

/**
 * Star rating block (Business and QR Menu pages): POST /api/reviews/{slug} (Turnstile, limits,
 * de-duplication, bots, refused pages, the Google link from the published page only and never on the
 * 1-3 star path), the Google review link allowlist on save, GET /api/me/reviews, and retention.
 */

afterAll(async () => {
  await stopBoss();
});

const LINK_A = "https://g.page/r/CabcXYZ/review";
const LINK_B = "https://search.google.com/local/writereview?placeid=ChIJabc123";
const DAY_MS = 24 * 3600 * 1000;

type Answer = { ok?: true; redirect?: string | null; code?: string; error?: string; retryAfter?: number };

const rowsOf = (userId: string) => withSystem((tx) => tx.select().from(pageReviews).where(eq(pageReviews.userId, userId)).orderBy(pageReviews.id));

/** A visitor: one network and browser (so one visitor hash), sending ratings like the page does. */
function visitor(ua = BROWSER_UA, ip = freshIp()) {
  const client = new Client(ip);
  return {
    client,
    rate: (slug: string, body: Record<string, unknown>, opts: { headers?: Record<string, string>; origin?: string } = {}) =>
      client.post<Answer>(`/api/reviews/${slug}`, body, { headers: { "user-agent": ua, ...opts.headers }, origin: opts.origin }),
  };
}

const ratedPage = (googleUrl = LINK_A, kind: "business" | "menu" = "business") => publishedPage(kind, { reviews: { enabled: true, googleUrl } });

describe("POST /api/reviews/{slug}", () => {
  it("4-5 stars: recorded on the tap and answered with the published Google review link", async () => {
    const page = await ratedPage(LINK_A);
    const res = await visitor().rate(page.slug, { stars: 5, turnstileToken: "ok" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, redirect: LINK_A });
    const [row] = await rowsOf(page.user.id);
    expect(row).toMatchObject({ profileId: page.profileId, userId: page.user.id, stars: 5, message: null });
    expect(row!.visitorHash).toHaveLength(32);

    expect((await visitor().rate(page.slug, { stars: 4, turnstileToken: "ok" })).body).toEqual({ ok: true, redirect: LINK_A });
    expect((await rowsOf(page.user.id)).map((r) => r.stars)).toEqual([5, 4]);

    // A newer draft link is not used until Publish.
    expect((await saveDraft(page, { ...page.draft, reviews: { enabled: true, googleUrl: LINK_B } })).status).toBe(200);
    expect((await visitor().rate(page.slug, { stars: 5, turnstileToken: "ok" })).body).toEqual({ ok: true, redirect: LINK_A });
    expect((await publish(page)).status).toBe(200);
    expect((await visitor().rate(page.slug, { stars: 5, turnstileToken: "ok" })).body).toEqual({ ok: true, redirect: LINK_B });

    // A page without a link: recorded, no redirect.
    const plain = await ratedPage("", "menu");
    expect((await visitor().rate(plain.slug, { stars: 5, turnstileToken: "ok" })).body).toEqual({ ok: true, redirect: null });
    expect(await rowsOf(plain.user.id)).toHaveLength(1);

    // The browser can't name the redirect.
    const before = (await rowsOf(page.user.id)).length;
    expect((await visitor().rate(page.slug, { stars: 5, turnstileToken: "ok", redirect: "https://evil.example" })).status).toBe(400);
    expect(await rowsOf(page.user.id)).toHaveLength(before);
  });

  it("1-3 stars: recorded with the trimmed note; the answer has no redirect and never mentions Google", async () => {
    const page = await ratedPage(LINK_A);
    const res = await visitor().rate(page.slug, { stars: 2, message: "  Slow service.\nThe tea was cold.\t ", turnstileToken: "ok" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.body).not.toHaveProperty("redirect");
    expect(JSON.stringify(res.body).toLowerCase()).not.toContain("google");
    const quiet = await visitor().rate(page.slug, { stars: 1, turnstileToken: "ok" });
    expect(quiet.body).toEqual({ ok: true });
    expect(JSON.stringify(quiet.body).toLowerCase()).not.toContain("google");
    const blank = await visitor().rate(page.slug, { stars: 3, message: "   ", turnstileToken: "ok" });
    expect(blank.body).toEqual({ ok: true });
    expect((await rowsOf(page.user.id)).map((r) => [r.stars, r.message])).toEqual([
      [2, "Slow service.\nThe tea was cold."],
      [1, null],
      [3, null],
    ]);
  });

  it("refuses invalid bodies and stores nothing", async () => {
    const page = await ratedPage();
    const v = visitor();
    for (const body of [
      { stars: 0, turnstileToken: "ok" },
      { stars: 6, turnstileToken: "ok" },
      { stars: "5", turnstileToken: "ok" },
      { stars: 2.5, turnstileToken: "ok" },
      { turnstileToken: "ok" },
      { stars: 5, message: "Great!", turnstileToken: "ok" },
      { stars: 4, message: "", turnstileToken: "ok" },
      { stars: 2, message: "x".repeat(LIMITS.reviews.messageMax + 1), turnstileToken: "ok" },
      { stars: 2, message: "bad\u0001note", turnstileToken: "ok" },
      { stars: 2, message: "bad\u007fnote", turnstileToken: "ok" },
      { stars: 2, turnstileToken: "ok", name: "x" },
      { stars: 2, turnstileToken: "x".repeat(2049) },
    ]) {
      const res = await v.rate(page.slug, body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(res.body.code).toBeUndefined();
    }
    const raw = await fetch(`${v.client.base}/api/reviews/${page.slug}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(v.client.base).origin, "x-real-ip": v.client.ip, "user-agent": BROWSER_UA },
      body: "stars=5",
    });
    expect(raw.status).toBe(400);
    // The longest note is fine.
    expect((await v.rate(page.slug, { stars: 2, message: "x".repeat(LIMITS.reviews.messageMax), turnstileToken: "ok" })).status).toBe(200);
    expect((await rowsOf(page.user.id)).map((r) => r.message?.length)).toEqual([LIMITS.reviews.messageMax]);
  });

  it("needs a robot check on every rating", async () => {
    const page = await ratedPage();
    for (const body of [{ stars: 5 }, { stars: 2, message: "Hi" }, { stars: 5, turnstileToken: "fail-token" }, { stars: 1, turnstileToken: "" }]) {
      const res = await visitor().rate(page.slug, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.code).toBe("turnstile_required");
      expect(res.body).not.toHaveProperty("redirect");
    }
    expect(await rowsOf(page.user.id)).toEqual([]);
  });

  it("limits ratings per page and visitor (20 per 10 minutes) and per network (60 per hour)", async () => {
    const page = await ratedPage();
    const v = visitor();
    for (let i = 0; i < LIMITS.reviews.perPageAndVisitor.points; i++) {
      expect((await v.rate(page.slug, { stars: 5, turnstileToken: i % 2 ? "ok" : undefined })).status).toBeLessThan(429);
    }
    const over = await v.rate(page.slug, { stars: 5, turnstileToken: "ok" });
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(over.body.error).toBe("Too many ratings from this network. Please try again in a few minutes.");
    expect(await rowsOf(page.user.id)).toHaveLength(1);

    const n = visitor();
    await limiter("review_ip", LIMITS.reviews.perIpHour).penalty(n.client.ip, LIMITS.reviews.perIpHour.points);
    const net = await n.rate(page.slug, { stars: 2, turnstileToken: "ok" });
    expect(net.status).toBe(429);
    expect(Number(net.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await rowsOf(page.user.id)).toHaveLength(1);
  });

  it("stores one rating per visitor in 1 minute, for repeated and parallel taps", async () => {
    const page = await ratedPage(LINK_A);
    const v = visitor();
    for (const stars of [5, 5]) expect((await v.rate(page.slug, { stars, turnstileToken: "ok" })).body).toEqual({ ok: true, redirect: LINK_A });
    expect((await v.rate(page.slug, { stars: 2, message: "Changed my mind", turnstileToken: "ok" })).body).toEqual({ ok: true });
    const w = visitor();
    const answers = await Promise.all(Array.from({ length: 4 }, () => w.rate(page.slug, { stars: 4, turnstileToken: "ok" })));
    for (const a of answers) expect(a.body).toEqual({ ok: true, redirect: LINK_A });
    const rows = await rowsOf(page.user.id);
    expect(rows.map((r) => r.stars).sort()).toEqual([4, 5]);
    expect(rows.every((r) => r.message === null)).toBe(true);
  });

  it("stores the same visitor's next rating once the duplicate window has passed (customers sharing one network and browser)", async () => {
    const page = await ratedPage(LINK_A);
    const v = visitor();
    expect((await v.rate(page.slug, { stars: 5, turnstileToken: "ok" })).body).toEqual({ ok: true, redirect: LINK_A });
    // The first rating is now just older than the window.
    await withSystem((tx) =>
      tx
        .update(pageReviews)
        .set({ createdAt: new Date(Date.now() - (LIMITS.reviews.duplicateWindowSeconds + 5) * 1000) })
        .where(eq(pageReviews.userId, page.user.id)),
    );
    expect((await v.rate(page.slug, { stars: 2, message: "Food was cold", turnstileToken: "ok" })).body).toEqual({ ok: true });
    expect((await rowsOf(page.user.id)).map((r) => [r.stars, r.message])).toEqual([
      [5, null],
      [2, "Food was cold"],
    ]);
  });

  it("answers bots and link previews normally but stores nothing", async () => {
    const page = await ratedPage(LINK_A);
    const bot = await visitor(WHATSAPP_UA).rate(page.slug, { stars: 5, turnstileToken: "ok" });
    expect(bot.body).toEqual({ ok: true, redirect: LINK_A });
    const prefetch = await visitor().rate(page.slug, { stars: 2, message: "x", turnstileToken: "ok" }, { headers: { "sec-purpose": "prefetch" } });
    expect(prefetch.body).toEqual({ ok: true });
    expect(await rowsOf(page.user.id)).toEqual([]);
  });

  it("answers 404 for pages without a live rating block, and 403 for cross-site posts", async () => {
    const draftOnly = await pageUser();
    const draft = await onboard(draftOnly, "business");
    expect((await saveDraft(draftOnly, { ...draft, reviews: { enabled: true, googleUrl: LINK_A } })).status).toBe(200);
    const off = await publishedPage("business", { reviews: { enabled: false, googleUrl: LINK_A } });
    const none = await publishedPage("business");
    const personal = await publishedPage("personal", { reviews: { enabled: true, googleUrl: LINK_A } });
    const switchedOff = await ratedPage();
    const suspended = await ratedPage();
    const owner = await signedInOwner();
    expect((await owner.client.post(`/api/owner/codes/${switchedOff.user.publicId}/switch-off`)).status).toBe(200);
    expect((await owner.client.post(`/api/owner/users/${suspended.user.id}/suspend`)).status).toBe(200);
    for (const slug of [draftOnly.slug, off.slug, none.slug, personal.slug, switchedOff.slug, suspended.slug, `no-such-page-${randomBytes(4).toString("hex")}`]) {
      const res = await visitor().rate(slug, { stars: 5, turnstileToken: "ok" });
      expect(res.status, slug).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain("g.page");
    }
    const live = await ratedPage();
    expect((await visitor().rate(live.slug, { stars: 5, turnstileToken: "ok" }, { origin: "https://evil.example" })).status).toBe(403);
    for (const user of [draftOnly.user.id, off.user.id, none.user.id, personal.user.id, switchedOff.user.id, suspended.user.id, live.user.id]) {
      expect(await rowsOf(user)).toEqual([]);
    }
  });

  it("the page HTML never carries the Google review link", async () => {
    const page = await ratedPage(LINK_A);
    const res = await fetch(`${new Client().base}/p/${page.slug}`, { headers: { "user-agent": BROWSER_UA, "x-real-ip": freshIp() } });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("CabcXYZ");
  });
});

describe("Google review link allowlist on save (PUT /api/me/profile)", () => {
  it("refuses links outside Google's review pages and accepts g.page review links", async () => {
    const page = await publishedPage("business");
    const withLink = (googleUrl: string): Profile => ({ ...page.draft, reviews: { enabled: true, googleUrl } });
    for (const url of ["https://evil.example/r", "http://g.page/r/x", "https://g.page.evil.example/r/x", "https://www.google.com/url?q=https://evil.example", "https://evil.example@g.page/r/x"]) {
      expect((await saveDraft(page, withLink(url))).status, url).toBe(400);
    }
    expect((await saveDraft(page, withLink("https://g.page/r/CabcXYZ/review"))).status).toBe(200);
  });
});

describe("GET /api/me/reviews", () => {
  it("returns only the shop's own summary and 1-3 star notes, newest first, 20 per page", async () => {
    const page = await ratedPage();
    const other = await ratedPage();
    const hash = () => randomBytes(32);
    await withSystem(async (tx) => {
      await tx.insert(pageReviews).values(
        Array.from({ length: 25 }, (_, i) => ({ profileId: page.profileId, userId: page.user.id, stars: (i % 3) + 1, message: i === 0 ? null : `Note ${i}`, visitorHash: hash() })),
      );
      await tx.insert(pageReviews).values([4, 5, 5, 5].map((stars) => ({ profileId: page.profileId, userId: page.user.id, stars, visitorHash: hash() })));
      await tx.insert(pageReviews).values({ profileId: other.profileId, userId: other.user.id, stars: 1, message: "Other shop's note", visitorHash: hash() });
    });

    const first = await page.client.get<ReviewsPage>("/api/me/reviews");
    expect(first.status).toBe(200);
    expect(first.body.summary).toEqual({ total: 29, average: 2.34, counts: { 1: 9, 2: 8, 3: 8, 4: 1, 5: 3 } });
    expect(first.body.feedback).toHaveLength(LIMITS.reviews.pageSize);
    expect(first.body.feedback[0]).toMatchObject({ stars: 1, message: "Note 24" });
    expect(first.body.feedback.every((f) => f.stars <= 3)).toBe(true);
    const ids = first.body.feedback.map((f) => f.id);
    expect([...ids].sort((a, b) => b - a)).toEqual(ids);
    expect(new Date(first.body.feedback[0]!.createdAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(first.body.next).toBe(ids[ids.length - 1]);
    expect(JSON.stringify(first.body)).not.toContain("Other shop's note");
    expect(JSON.stringify(first.body)).not.toContain("visitor");

    const second = await page.client.get<ReviewsPage>(`/api/me/reviews?before=${first.body.next}`);
    expect(second.status).toBe(200);
    expect(second.body.summary).toBeUndefined();
    expect(second.body.feedback.map((f) => f.message)).toEqual(["Note 4", "Note 3", "Note 2", "Note 1", null]);
    expect(second.body.next).toBeNull();

    const theirs = await other.client.get<ReviewsPage>("/api/me/reviews");
    expect(theirs.body.summary).toEqual({ total: 1, average: 1, counts: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 0 } });
    expect(theirs.body.feedback.map((f) => f.message)).toEqual(["Other shop's note"]);

    const empty = await (await publishedPage("menu")).client.get<ReviewsPage>("/api/me/reviews");
    expect(empty.body).toEqual({ summary: { total: 0, average: null, counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } }, feedback: [], next: null });

    for (const query of ["?days=7", "?before=abc", "?before=-1", "?before=1&before=2", `?before=${"9".repeat(19)}`]) {
      expect((await page.client.get(`/api/me/reviews${query}`)).status, query).toBe(400);
    }
    expect((await new Client().get("/api/me/reviews")).status).toBe(401);
  });
});

describe("retention", () => {
  it(`purgeReviews() deletes ratings older than ${LIMITS.reviews.keepDays} days and keeps newer ones`, async () => {
    const page = await publishedPage("business");
    await withSystem((tx) =>
      tx.insert(pageReviews).values([
        { profileId: page.profileId, userId: page.user.id, stars: 2, message: "Old note", visitorHash: Buffer.alloc(32, 1), createdAt: new Date(Date.now() - 181 * DAY_MS) },
        { profileId: page.profileId, userId: page.user.id, stars: 5, visitorHash: Buffer.alloc(32, 2), createdAt: new Date(Date.now() - 179 * DAY_MS) },
        { profileId: page.profileId, userId: page.user.id, stars: 3, message: "Fresh note", visitorHash: Buffer.alloc(32, 3) },
      ]),
    );
    expect(await purgeReviews()).toBeGreaterThanOrEqual(1);
    const left = await rowsOf(page.user.id);
    expect(left.map((r) => r.stars).sort()).toEqual([3, 5]);
    expect(left.map((r) => r.message)).not.toContain("Old note");
  });
});
