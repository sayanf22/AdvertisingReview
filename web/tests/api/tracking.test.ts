import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Analytics } from "@/lib/analytics";
import { alertDelivery, alertEmailBudget, alertEmailBudgetKey, takeAlertEmail } from "@/server/alerts/delivery";
import { purgeEvents, rollupAnalytics, rotateSalts } from "@/server/analytics/jobs";
import { addDays, shopDay } from "@/server/analytics/time";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { alertEvents, dailySalts, dailyStats, emailSuppressions, linkEvents, profiles, scanEvents, users } from "@/server/db/schema";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";
import { PAGE_COOKIE } from "@/server/scan/unknown-slugs";
import { LIVE_PAGE_FIELDS } from "@/server/tracking/live-page";
import { makeCard, scan, signedInOwner } from "../support/cards";
import { makeOwnerAccount } from "../support/fixtures";
import { Client, freshIp } from "../support/http";
import { expectNoMail, waitForMail } from "../support/mailbox";
import { BROWSER_UA, onboard, pageUser, publish, publishedPage, saveDraft, visit, WHATSAPP_UA } from "../support/pages";

/**
 * Phase D, counting (plan section 10, D20, D28; section 15 row "WhatsApp preview / Sec-Purpose: prefetch
 * not counted"), Gaadi Hatao alert limits, alert emails and owner details, and the analytics API with
 * scripted counts.
 */

afterAll(async () => {
  await stopBoss();
});

const LINKS = [
  { id: "l1", kind: "website" as const, label: "Website", url: "shop.example/menu" },
  { id: "l2", kind: "phone" as const, label: "Call us", url: "98765 43210" },
  { id: "l3", kind: "email" as const, label: "Email", url: "hello@shop.example" },
  { id: "l4", kind: "whatsapp" as const, label: "WhatsApp", url: "+91 98765 43210" },
];

const views = (userId: string, medium: "qr" | "nfc" | "link") =>
  withSystem(async (tx) => (await tx.select().from(scanEvents).where(and(eq(scanEvents.userId, userId), eq(scanEvents.medium, medium)))).length);
const clicks = (userId: string) => withSystem((tx) => tx.select().from(linkEvents).where(eq(linkEvents.userId, userId)));

/** A visitor's browser: one IP, one user agent, cookies kept. */
function visitor(ua = BROWSER_UA) {
  const client = new Client();
  return {
    client,
    beacon: (event: Record<string, unknown>, headers: Record<string, string> = {}) => client.post("/api/events", event, { headers: { "user-agent": ua, ...headers } }),
    go: (slug: string, linkId: string, opts: { method?: "GET" | "HEAD"; headers?: Record<string, string> } = {}) =>
      fetch(`${client.base}/go/${slug}/${linkId}`, { method: opts.method ?? "GET", redirect: "manual", headers: { "x-real-ip": client.ip, "user-agent": ua, ...opts.headers } }),
  };
}

describe("POST /api/events", () => {
  it("counts a shared-link view once per visitor per 30 s, and nothing for scans, bots, prefetch or cross-site posts", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const v = visitor();
    expect((await v.beacon({ type: "view", slug: page.slug, source: "link", at: Date.now() })).status).toBe(204);
    expect((await v.beacon({ type: "view", slug: page.slug, source: "link" })).status).toBe(204);
    expect(await views(page.user.id, "link")).toBe(1);
    await visitor().beacon({ type: "view", slug: page.slug, source: "link" });
    expect(await views(page.user.id, "link")).toBe(2);

    // Arrived through /q: the scan counted, the beacon doesn't count again and clears the marker.
    const scanned = visitor();
    scanned.client.cookies.set("dtt_src", "qr");
    const res = await scanned.beacon({ type: "view", slug: page.slug, source: "qr" });
    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie().join(";")).toMatch(/dtt_src=;.*Max-Age=0/);
    expect(scanned.client.cookies.has("dtt_src")).toBe(false);

    await visitor(WHATSAPP_UA).beacon({ type: "view", slug: page.slug, source: "link" });
    await visitor("facebookexternalhit/1.1").beacon({ type: "view", slug: page.slug, source: "link" });
    await visitor().beacon({ type: "view", slug: page.slug, source: "link" }, { "sec-purpose": "prefetch" });
    await visitor().client.post("/api/events", { type: "view", slug: page.slug, source: "link" }, { headers: { "user-agent": BROWSER_UA }, origin: "https://evil.example" });
    expect(await views(page.user.id, "link")).toBe(2);
  });

  it("counts nothing for a signed-in owner previewing a page", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const owner = await signedInOwner();
    const res = await owner.client.post("/api/events", { type: "view", slug: page.slug, source: "link" }, { headers: { "user-agent": BROWSER_UA } });
    expect(res.status).toBe(204);
    expect(await views(page.user.id, "link")).toBe(0);
  });

  it("the live page shows only buttons that go somewhere", async () => {
    const page = await publishedPage("business", {
      links: [
        { id: "a", kind: "website", label: "Real button", url: "shop.example" },
        { id: "b", kind: "phone", label: "Dead button", url: "#" },
      ],
    });
    const { html } = await visit(page.slug);
    expect(html).toContain("Real button");
    expect(html).not.toContain("Dead button");
  });
  it("counts beacon clicks only for phone and email buttons, flagged approximate", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const v = visitor();
    for (const [linkId, kind] of [["l1", "website"], ["l2", "phone"], ["l3", "email"], ["l4", "whatsapp"], ["nope", "link"]]) {
      expect((await v.beacon({ type: "click", slug: page.slug, linkId, kind })).status).toBe(204);
    }
    const rows = await clicks(page.user.id);
    expect(rows.map((r) => [r.linkId, r.approximate]).sort()).toEqual([
      ["l2", true],
      ["l3", true],
    ]);
  });

  it("refuses malformed or oversized bodies and ignores unknown or inactive pages", async () => {
    const v = visitor();
    expect((await v.beacon({ type: "view", slug: "x", source: "link", extra: 1 })).status).toBe(400);
    expect((await v.beacon({ type: "hack", slug: "x" })).status).toBe(400);
    expect((await v.beacon({ type: "alert", slug: "x", message: "y".repeat(3000) })).status).toBe(400);
    expect((await v.beacon({ type: "view", slug: "no-such-page", source: "link" })).status).toBe(204);
    const unpublished = await pageUser();
    expect((await v.beacon({ type: "view", slug: unpublished.slug, source: "link" })).status).toBe(204);
    expect(await views(unpublished.user.id, "link")).toBe(0);
  });

  it("drops events over 300 an hour per IP", async () => {
    const page = await publishedPage("business");
    const ip = freshIp();
    const send = (i: number) =>
      new Client(ip).post("/api/events", { type: "view", slug: page.slug, source: "link" }, { headers: { "user-agent": `${BROWSER_UA} v${i}` } });
    for (let i = 0; i < 300; i += 25) await Promise.all(Array.from({ length: 25 }, (_, k) => send(i + k)));
    const counted = await views(page.user.id, "link");
    expect(counted).toBe(300);
    expect((await send(1000)).status).toBe(204);
    expect(await views(page.user.id, "link")).toBe(300);
  });
});

describe("GET /go/{slug}/{linkId}", () => {
  it("redirects to the page's own https link and counts it once per visitor per 30 s", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const v = visitor();
    const res = await v.go(page.slug, "l1");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://shop.example/menu");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await v.go(page.slug, "l1")).status).toBe(302);
    const wa = await v.go(page.slug, "l4");
    expect(wa.headers.get("location")).toBe("https://wa.me/919876543210");
    const rows = await clicks(page.user.id);
    expect(rows.map((r) => [r.linkId, r.approximate]).sort()).toEqual([
      ["l1", false],
      ["l4", false],
    ]);

    // The target never comes from the request.
    const sneaky = await fetch(`${v.client.base}/go/${page.slug}/l1?to=https://evil.example`, { redirect: "manual", headers: { "user-agent": BROWSER_UA } });
    expect(sneaky.headers.get("location")).toBe("https://shop.example/menu");
  });

  it("doesn't count HEAD, prefetch, link previews or bots", async () => {
    const page = await publishedPage("business", { links: LINKS });
    expect((await visitor().go(page.slug, "l1", { method: "HEAD" })).status).toBe(302);
    expect((await visitor().go(page.slug, "l1", { headers: { "sec-purpose": "prefetch" } })).status).toBe(302);
    expect((await visitor(WHATSAPP_UA).go(page.slug, "l1")).status).toBe(302);
    expect((await visitor("curl/8.5.0").go(page.slug, "l1")).status).toBe(302);
    expect(await clicks(page.user.id)).toHaveLength(0);
  });

  it("answers 404 for phone and email buttons, unknown links and pages that aren't live", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const unpublished = await pageUser();
    for (const [slug, id] of [[page.slug, "l2"], [page.slug, "l3"], [page.slug, "zz"], ["no-such-page", "l1"], [unpublished.slug, "l1"], [page.slug, "a/b"]]) {
      expect((await visitor().go(slug!, id!)).status, `${slug}/${id}`).toBe(404);
    }
  });

  it("QR scans from WhatsApp previews and prefetch are not counted either", async () => {
    const page = await publishedPage("business");
    await scan(`/q/${page.user.publicId}`, { ua: WHATSAPP_UA });
    await scan(`/q/${page.user.publicId}`, { headers: { "sec-purpose": "prefetch;prerender" } });
    await scan(`/t/${page.user.publicId}`, { headers: { purpose: "prefetch" } });
    expect(await views(page.user.id, "qr")).toBe(0);
    expect(await views(page.user.id, "nfc")).toBe(0);
    await scan(`/q/${page.user.publicId}`);
    expect(await views(page.user.id, "qr")).toBe(1);
  });

  it("follows publish, card switch-off and account suspend at once, though live pages are cached (review #5)", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const owner = await signedInOwner();
    const go = async () => {
      const res = await visitor().go(page.slug, "l1");
      return { status: res.status, location: res.headers.get("location") };
    };
    expect(await go()).toEqual({ status: 302, location: "https://shop.example/menu" });

    const moved = LINKS.map((l) => (l.id === "l1" ? { ...l, url: "shop.example/new-menu" } : l));
    expect((await saveDraft(page, { ...page.draft, links: moved })).status).toBe(200);
    expect(await go()).toEqual({ status: 302, location: "https://shop.example/menu" });
    expect((await publish(page)).status).toBe(200);
    expect(await go()).toEqual({ status: 302, location: "https://shop.example/new-menu" });

    expect((await owner.client.post(`/api/owner/codes/${page.user.publicId}/switch-off`)).status).toBe(200);
    expect((await go()).status).toBe(404);
    expect((await owner.client.post(`/api/owner/codes/${page.user.publicId}/switch-on`)).status).toBe(200);
    expect((await go()).status).toBe(302);

    expect((await owner.client.post(`/api/owner/users/${page.user.id}/suspend`)).status).toBe(200);
    expect((await go()).status).toBe(404);
    expect((await visitor().beacon({ type: "view", slug: page.slug, source: "link" })).status).toBe(204);
    expect(await views(page.user.id, "link")).toBe(0);
    expect((await owner.client.post(`/api/owner/users/${page.user.id}/reactivate`)).status).toBe(200);
    expect(await go()).toEqual({ status: 302, location: "https://shop.example/new-menu" });
  });

  it("reads only the links and vehicle fields of a live page (review #5 evidence)", async () => {
    const menu = Array.from({ length: 2 }, (_, c) => ({
      id: `c${c}`,
      title: `Category ${c}`,
      items: Array.from({ length: 40 }, (_, i) => ({ id: `d${c}-${i}`, name: `Dish ${c}-${i}`.padEnd(40, "x"), price: "90", desc: "Fresh".padEnd(80, "y") })),
    }));
    const page = await publishedPage("menu", { menuMode: "dishes", menu, links: LINKS });
    const [row] = await withSystem((tx) =>
      tx
        .select({ full: sql<number>`pg_column_size(${profiles.published})`, text: sql<number>`octet_length(${profiles.published}::text)`, projection: sql<number>`octet_length((${LIVE_PAGE_FIELDS})::text)` })
        .from(profiles)
        .where(eq(profiles.id, page.profileId)),
    );
    console.log(`[evidence] live page ${page.slug}: pg_column_size(published) ${row!.full} B, published as text ${row!.text} B, projection as text ${row!.projection} B`);
    expect(Number(row!.text)).toBeGreaterThan(12_000);
    expect(Number(row!.projection)).toBeLessThan(1_000);
    const v = visitor();
    expect((await v.go(page.slug, "l1")).headers.get("location")).toBe("https://shop.example/menu");
    expect((await v.beacon({ type: "click", slug: page.slug, linkId: "l2", kind: "phone" })).status).toBe(204);
    expect(await clicks(page.user.id)).toHaveLength(2);
  });
});

describe("POST /api/alerts/{slug} (Gaadi Hatao)", () => {
  const alert = (client: Client, slug: string, body: Record<string, unknown>) =>
    client.post<{ ok?: true; delivered?: boolean; code?: string; error?: string }>(`/api/alerts/${slug}`, body);
  const alertRows = (userId: string) => withSystem((tx) => tx.select().from(alertEvents).where(eq(alertEvents.userId, userId)));

  // Alert emails across all cars share one budget per UTC day; each test starts with today's unused.
  beforeEach(async () => {
    await alertEmailBudget().delete(alertEmailBudgetKey());
  });

  it("needs Turnstile from the 2nd alert per network and allows 3 per 10 minutes", async () => {
    const page = await publishedPage("vehicle");
    const c = new Client();
    expect((await alert(c, page.slug, { message: 0 })).status).toBe(200);
    const second = await alert(c, page.slug, { message: 1 });
    expect(second.status).toBe(400);
    expect(second.body.code).toBe("turnstile_required");
    expect((await alert(c, page.slug, { message: 1, turnstileToken: "fail-token" })).status).toBe(400);
    expect((await alert(c, page.slug, { message: 1, turnstileToken: "ok" })).status).toBe(200);
    expect((await alert(c, page.slug, { message: 2, turnstileToken: "ok" })).status).toBe(200);
    const fourth = await alert(c, page.slug, { message: 3, turnstileToken: "ok" });
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get("retry-after")).toBeTruthy();
    expect((await alert(new Client(), page.slug, { message: 0 })).status).toBe(200);

    const rows = await alertRows(page.user.id);
    expect(rows.map((r) => r.messageIndex).sort()).toEqual([0, 0, 1, 2]);
    expect(rows.every((r) => r.ipHash.length === 32 && r.delivered === true)).toBe(true);
  });

  it("emails the alert to the car owner's sign-in address; the visitor gets only ok and delivered", async () => {
    const page = await publishedPage("vehicle");
    const v = page.draft.vehicle!;
    const after = Date.now();
    const res = await alert(new Client(), page.slug, { message: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, delivered: true });

    const mail = await waitForMail(page.user.email, "vehicle_alert", { after });
    expect(mail.subject).toBe(`Gaadi Hatao alert for ${v.plate || "your car"}`);
    expect(mail.text).toContain(`Hi ${page.user.name},`);
    expect(mail.text).toContain(`"${v.messages[1]}"`);
    expect(mail.text).toMatch(/Sent at \d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2}\s?[ap]m \(India time\)\./i);
    expect((await alertRows(page.user.id)).map((r) => r.delivered)).toEqual([true]);
  });

  it("tells the visitor when the alert could not be emailed: a bounced address, or the day's alert email budget is used", async () => {
    const after = Date.now();
    const bounced = await publishedPage("vehicle");
    await withSystem((tx) => tx.insert(emailSuppressions).values({ email: bounced.user.email, reason: "bounce" }));
    expect((await alert(new Client(), bounced.slug, { message: 0 })).body).toEqual({ ok: true, delivered: false });

    const car = await publishedPage("vehicle");
    await alertEmailBudget().penalty(alertEmailBudgetKey(), LIMITS.gaadiHatao.emailsPerDay.points);
    const res = await alert(new Client(), car.slug, { message: 0 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, delivered: false });

    // Still counted for the owner's analytics, just not emailed.
    expect((await alertRows(bounced.user.id)).map((r) => r.delivered)).toEqual([false]);
    expect((await alertRows(car.user.id)).map((r) => r.delivered)).toEqual([false]);
    await expectNoMail(car.user.email, "vehicle_alert", 3_000, after);
    await expectNoMail(bounced.user.email, "vehicle_alert", 0, after);
  });

  it("caps alert emails for one car per day and tells the owner once", async () => {
    const [car, other] = [await publishedPage("vehicle"), await publishedPage("vehicle")];
    const send = (page: typeof car) => alertDelivery().deliver({ profileId: page.profileId, userId: page.user.id, qrId: page.user.cardId, message: "Lights are on", plate: "TR 01 AB 1234" });
    const owner = await makeOwnerAccount();
    const after = Date.now();
    for (let i = 0; i < LIMITS.gaadiHatao.emailsPerCarDay.points; i++) expect(await send(car), `alert ${i + 1}`).toBe(true);
    expect(await send(car)).toBe(false);
    expect(await send(car)).toBe(false);
    // Another car still gets through.
    expect(await send(other)).toBe(true);
    const mail = await waitForMail(owner.email, "owner_car_alerts_capped", { after });
    expect(mail.text).toContain("TR 01 AB 1234");
  });

  describe("alert email budget", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("counts per UTC day, so a 24-hour window opened the evening before can't add a second batch within one Resend day", async () => {
      const cap = LIMITS.gaadiHatao.emailsPerDay.points;
      const take = async (n: number) => {
        let sent = 0;
        for (let i = 0; i < n; i++) if (await takeAlertEmail()) sent++;
        return sent;
      };
      // Future dates, so the app's clean-up of expired limiter rows (real clock) leaves these alone.
      for (const day of ["2031-03-09", "2031-03-10", "2031-03-11"]) await alertEmailBudget().delete(alertEmailBudgetKey(new Date(`${day}T12:00:00Z`)));
      vi.useFakeTimers({ toFake: ["Date"] });
      const at = (iso: string) => vi.setSystemTime(new Date(iso));

      // A few alerts late on 9 March (UTC): a plain 24-hour window would then run until 18:00 on 10 March.
      at("2031-03-09T18:00:00Z");
      expect(await take(5)).toBe(5);
      // 10 March gets the full cap, not what that window had left...
      at("2031-03-10T00:30:00Z");
      expect(await take(cap + 5)).toBe(cap);
      // ...and nothing more once that window would have ended, up to 00:00 UTC.
      at("2031-03-10T18:30:00Z");
      expect(await take(5)).toBe(0);
      at("2031-03-10T23:59:59Z");
      expect(await take(1)).toBe(0);
      // Resend's daily quota resets at 00:00 UTC, and so does the budget.
      at("2031-03-11T00:00:01Z");
      expect(await take(1)).toBe(1);
    });
  });

  it("pauses a car's alerts after 30 in a day", async () => {
    const page = await publishedPage("vehicle");
    const results = await Promise.all(Array.from({ length: 30 }, () => alert(new Client(), page.slug, { message: 0 })));
    expect(results.every((r) => r.status === 200)).toBe(true);
    const paused = await alert(new Client(), page.slug, { message: 0 });
    expect(paused.status).toBe(429);
    expect(paused.body.error).toBe("Is gaadi ke alerts aaj ke liye band hain.");
  });

  it("20 parallel alerts from one network send 1 and take 1 from the car's daily budget", async () => {
    const page = await publishedPage("vehicle");
    const c = new Client();
    const results = await Promise.all(Array.from({ length: 20 }, () => alert(c, page.slug, { message: 0 })));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200).length, statuses.join(",")).toBe(1);
    expect(statuses.every((s) => s === 200 || s === 400 || s === 429), statuses.join(",")).toBe(true);
    const day = await limiter("alert_qr_day", LIMITS.gaadiHatao.perQrDay).get(page.user.cardId);
    expect(day?.consumed).toBe(1);
    expect(await alertRows(page.user.id)).toHaveLength(1);
  });

  it("refuses unknown messages, non-vehicle pages and cross-site posts", async () => {
    const car = await publishedPage("vehicle");
    const shop = await publishedPage("business");
    expect((await alert(new Client(), car.slug, { message: 5 })).status).toBe(400);
    expect((await alert(new Client(), car.slug, { message: "0" })).status).toBe(400);
    expect((await alert(new Client(), shop.slug, { message: 0 })).status).toBe(404);
    expect((await alert(new Client(), "no-such-car", { message: 0 })).status).toBe(404);
    expect((await new Client().post(`/api/alerts/${car.slug}`, { message: 0 }, { origin: "https://evil.example" })).status).toBe(403);
  });
});

describe("Gaadi Hatao page: owner details and Call driver", () => {
  it("starts with the account's name and number, and a scan opens a page that shows them with a Call driver link", async () => {
    const page = await pageUser();
    await withSystem((tx) => tx.update(users).set({ phone: "+919876543210" }).where(eq(users.id, page.user.id)));
    const draft = await onboard(page, "vehicle");
    expect(draft.vehicle).toMatchObject({ owner: page.user.name, phone: "+919876543210" });
    expect(draft.links.some((l) => l.kind === "phone")).toBe(false);
    expect((await publish(page)).status).toBe(200);

    const scanned = await scan(`/q/${page.user.publicId}`);
    expect(scanned.status).toBe(302);
    expect(new URL(scanned.location!, "http://x").pathname).toBe(`/p/${page.slug}`);
    const { status, html } = await visit(page.slug);
    expect(status).toBe(200);
    expect(html).toContain(page.user.name);
    expect(html).toContain("+919876543210");
    expect(html).toContain('href="tel:+919876543210"');
    expect(html).toContain("Call driver");
    // The sign-in email (where alerts go) is never on the page, and the page is kept out of search.
    expect(html).not.toContain(page.user.email);
    expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);
  });

  it("shows the number the owner typed in the editor, and refuses anything that isn't a phone number", async () => {
    const page = await publishedPage("vehicle");
    const vehicle = page.draft.vehicle!;
    for (const phone of ["javascript:alert(1)", "tel:+919876543210", "call me", "12345", `+91 98765${"0".repeat(12)}`]) {
      const res = await saveDraft(page, { ...page.draft, vehicle: { ...vehicle, phone } });
      expect(res.status, phone).toBe(400);
    }
    expect((await saveDraft(page, { ...page.draft, vehicle: { ...vehicle, owner: "Asha Verma", phone: "+91 94360-12345" } })).status).toBe(200);
    expect((await publish(page)).status).toBe(200);
    const { html } = await visit(page.slug);
    expect(html).toContain("Asha Verma");
    expect(html).toContain("+91 94360-12345");
    expect(html).toContain('href="tel:+919436012345"');
  });
});

describe("unknown page addresses (slugs can be guessed, Gaadi Hatao pages show the owner's number)", () => {
  const PHONE = "+919812345678";
  const go = (slug: string, client: Client, cookie?: string) =>
    fetch(`${client.base}/go/${slug}/l1`, { redirect: "manual", headers: { "x-real-ip": client.ip, "user-agent": BROWSER_UA, ...(cookie ? { cookie } : {}) } });
  const alert = (slug: string, client: Client) => client.post(`/api/alerts/${slug}`, { message: 0 });
  const alertsFor = (userId: string) => withSystem((tx) => tx.select().from(alertEvents).where(eq(alertEvents.userId, userId)));
  const scans = async (userId: string) => (await views(userId, "qr")) + (await views(userId, "nfc"));

  async function carPage() {
    const car = await pageUser();
    await withSystem((tx) => tx.update(users).set({ phone: PHONE }).where(eq(users.id, car.user.id)));
    await onboard(car, "vehicle");
    expect((await publish(car)).status).toBe(200);
    return car;
  }

  /** 60 unknown addresses from `ip`, spread over /p, /go and alerts, which count together. */
  async function tripLimit(ip: string) {
    const v = new Client(ip);
    for (let i = 0; i < LIMITS.pages.unknownSlugsPerIp.points; i++) {
      const slug = `no-such-car-${i}-${randomBytes(3).toString("hex")}`;
      const status = i % 3 === 0 ? (await visit(slug, undefined, ip)).status : i % 3 === 1 ? (await go(slug, v)).status : (await alert(slug, v)).status;
      expect(status, `${i}: ${slug}`).toBe(404);
    }
  }

  /** The page markers a response sets: the Set-Cookie lines, their paths, and a Cookie header sending one back. */
  function markers(headers: Headers) {
    const lines = headers.getSetCookie().filter((c) => c.startsWith(`${PAGE_COOKIE}=`));
    return { lines, paths: lines.map((l) => /Path=([^;]+)/.exec(l)?.[1]), cookie: lines[0]?.split(";")[0] ?? "" };
  }
  const pathsFor = (slug: string) => [`/p/${slug}`, `/go/${slug}`, `/api/alerts/${slug}`, `/api/reviews/${slug}`];

  it("after 60 unknown addresses from one network in 10 minutes, shared links there need the robot check: /p shows it, /go and alerts answer as unknown", async () => {
    const car = await carPage();
    const shop = await publishedPage("business", { links: LINKS });
    const ip = freshIp();
    const v = new Client(ip);

    // Real pages answer as usual and don't count.
    const before = await visit(car.slug, undefined, ip);
    expect(before.status).toBe(200);
    expect(before.html).toContain(PHONE);
    expect((await go(shop.slug, v)).status).toBe(302);

    await tripLimit(ip);

    // Every address now gets the same robot check, real or not: the owner's name and number are not sent.
    for (const slug of [car.slug, `no-such-car-${randomBytes(3).toString("hex")}`]) {
      const blocked = await visit(slug, undefined, ip);
      expect(blocked.status, slug).toBe(200);
      expect(blocked.html, slug).toContain("Quick check");
      expect(blocked.html, slug).toContain("Many page addresses were opened from this network.");
      expect(blocked.html, slug).not.toContain(PHONE);
      expect(blocked.html, slug).not.toContain(car.user.name);
    }
    expect((await go(shop.slug, v)).status).toBe(404);
    expect((await alert(car.slug, v)).status).toBe(404);
    expect(await alertsFor(car.user.id)).toHaveLength(0);
    // A forged marker doesn't help.
    const forged = `${PAGE_COOKIE}=${Math.floor(Date.now() / 1000) + 600}-${"A".repeat(43)}`;
    expect((await visit(car.slug, undefined, ip, forged)).html).toContain("Quick check");
    expect((await go(shop.slug, v, forged)).status).toBe(404);

    // Passing the check opens that one address for this browser: the page and its alerts.
    const browser = new Client(ip);
    expect((await browser.post("/api/pages/verify", { slug: car.slug, turnstileToken: "fail-x" })).status).toBe(400);
    expect((await browser.post("/api/pages/verify", { slug: "Not/A/Slug", turnstileToken: "ok" })).status).toBe(400);
    expect((await browser.post("/api/pages/verify", { slug: car.slug, turnstileToken: "ok" }, { origin: "https://evil.example" })).status).toBe(403);
    const passed = await browser.post("/api/pages/verify", { slug: car.slug, turnstileToken: "ok" });
    expect(passed.status).toBe(200);
    expect(passed.body).toEqual({ ok: true });
    const mark = markers(passed.headers);
    expect(mark.paths).toEqual(pathsFor(car.slug));
    const page = await visit(car.slug, undefined, ip, mark.cookie);
    expect(page.status).toBe(200);
    expect(page.html).toContain(PHONE);
    expect((await alert(car.slug, browser)).status).toBe(200);
    expect(await alertsFor(car.user.id)).toHaveLength(1);
    // The same answer for an address without a page, which then still answers 404 and still counts.
    const ghost = `no-such-car-${randomBytes(3).toString("hex")}`;
    const ghostPass = await new Client(ip).post("/api/pages/verify", { slug: ghost, turnstileToken: "ok" });
    expect(ghostPass.status).toBe(200);
    expect(ghostPass.body).toEqual({ ok: true });
    expect((await visit(ghost, undefined, ip, markers(ghostPass.headers).cookie)).status).toBe(404);
    // A marker opens only its own address.
    expect((await visit(shop.slug, undefined, ip, mark.cookie)).html).toContain("Quick check");
    expect((await go(shop.slug, v, mark.cookie)).status).toBe(404);

    // Other networks are not affected.
    const other = new Client();
    expect((await visit(car.slug)).status).toBe(200);
    expect((await go(shop.slug, other)).status).toBe(302);
    expect((await alert(car.slug, other)).status).toBe(200);
  });

  it("a card scan opens its page, its links and its alerts on a network over the limit", async () => {
    const car = await carPage();
    const shop = await publishedPage("business", { links: LINKS });
    const ip = freshIp();
    await tripLimit(ip);
    expect((await visit(car.slug, undefined, ip)).html).toContain("Quick check");

    // QR scan of the car: /q answers 302 /p/{slug} with the page marker for that page.
    const scanned = await scan(`/q/${car.user.publicId}`, { ip });
    expect(scanned.status).toBe(302);
    expect(new URL(scanned.location!).pathname).toBe(`/p/${car.slug}`);
    const mark = markers(scanned.headers);
    expect(mark.paths).toEqual(pathsFor(car.slug));
    for (const line of mark.lines) expect(line).toMatch(/^dtt_pg=\d+-[A-Za-z0-9_-]{43}; Path=[^;]+; Max-Age=3600; SameSite=Lax; HttpOnly$/);
    const page = await visit(car.slug, undefined, ip, mark.cookie);
    expect(page.status).toBe(200);
    expect(page.html).toContain(PHONE);
    expect(page.html).toContain("Call driver");
    const driver = new Client(ip);
    driver.cookies.set(PAGE_COOKIE, mark.cookie.slice(PAGE_COOKIE.length + 1));
    expect((await alert(car.slug, driver)).status).toBe(200);
    expect(await alertsFor(car.user.id)).toHaveLength(1);

    // NFC tap of the shop: its page and its https button work; the car's marker doesn't open the shop.
    const tapped = await scan(`/t/${shop.user.publicId}`, { ip });
    expect(new URL(tapped.location!).pathname).toBe(`/p/${shop.slug}`);
    const shopMark = markers(tapped.headers);
    expect(shopMark.paths).toEqual(pathsFor(shop.slug));
    expect((await visit(shop.slug, undefined, ip, shopMark.cookie)).status).toBe(200);
    const v = new Client(ip);
    const link = await go(shop.slug, v, shopMark.cookie);
    expect(link.status).toBe(302);
    expect(link.headers.get("location")).toBe("https://shop.example/menu");
    expect((await go(shop.slug, v, mark.cookie)).status).toBe(404);

    // /setup of a card with a published page hands over to /setup/{id}/open, which redirects to the
    // page with the marker and counts no scan (the scan was counted by /q or /t, or there was none).
    const counted = await scans(shop.user.id);
    const setup = await fetch(`${v.base}/setup/${shop.user.publicId}`, { redirect: "manual", headers: { "x-real-ip": ip, "user-agent": BROWSER_UA } });
    expect(setup.status).toBe(307);
    expect(new URL(setup.headers.get("location")!, v.base).pathname).toBe(`/setup/${shop.user.publicId}/open`);
    const open = await scan(`/setup/${shop.user.publicId}/open`, { ip });
    expect(open.status).toBe(302);
    expect(new URL(open.location!).pathname).toBe(`/p/${shop.slug}`);
    expect(open.headers.get("cache-control")).toBe("no-store");
    const openMark = markers(open.headers);
    expect(openMark.paths).toEqual(pathsFor(shop.slug));
    expect(open.headers.getSetCookie().some((c) => c.startsWith("dtt_src="))).toBe(false);
    expect((await visit(shop.slug, undefined, ip, openMark.cookie)).status).toBe(200);
    expect(await scans(shop.user.id)).toBe(counted);
    // Anything else on /setup/{id}/open goes back to /setup/{id}, like /q.
    const stock = await makeCard("in_stock");
    const back = await scan(`/setup/${stock.publicId}/open`, { ip });
    expect(back.status).toBe(302);
    expect(new URL(back.location!).pathname).toBe(`/setup/${stock.publicId}`);
    expect((await scan("/setup/abc/open", { ip })).status).toBe(404);
  });
});

describe("GET /api/me/analytics", () => {
  it("returns the Analytics shape with scripted counts for the user's own page only", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const other = await publishedPage("business", { links: LINKS });
    for (let i = 0; i < 3; i++) await scan(`/q/${page.user.publicId}`);
    for (let i = 0; i < 2; i++) await scan(`/t/${page.user.publicId}`);
    await visitor().beacon({ type: "view", slug: page.slug, source: "link" });
    await visitor().go(page.slug, "l1");
    await visitor().go(page.slug, "l1");
    await visitor().beacon({ type: "click", slug: page.slug, linkId: "l2", kind: "phone" });
    await scan(`/q/${other.user.publicId}`);

    const res = await page.client.get<Analytics>("/api/me/analytics?days=7");
    expect(res.status).toBe(200);
    const a = res.body;
    expect(Object.keys(a).sort()).toEqual(["change", "devices", "hours", "links", "series", "sources", "totals"]);
    expect(a.series).toHaveLength(7);
    expect(a.series.at(-1)).toEqual({ label: expect.stringMatching(/^\d{1,2} [A-Z][a-z]{2}$/), views: 6, clicks: 3 });
    expect(a.totals).toEqual({ views: 6, visitors: 6, scans: 3, taps: 2, clicks: 3, ctr: 50 });
    expect(a.change).toEqual({ views: 100, clicks: 100, scans: 100, taps: 100 });
    expect(a.links).toEqual([
      { id: "l1", label: "Website", kind: "website", clicks: 2 },
      { id: "l2", label: "Call us", kind: "phone", clicks: 1 },
      { id: "l3", label: "Email", kind: "email", clicks: 0 },
      { id: "l4", label: "WhatsApp", kind: "whatsapp", clicks: 0 },
    ]);
    expect(a.sources).toEqual([
      { name: "QR scan", value: 3 },
      { name: "NFC tap", value: 2 },
      { name: "Shared link", value: 1 },
    ]);
    expect(a.devices).toEqual([
      { name: "Mobile", value: 6 },
      { name: "Desktop", value: 0 },
      { name: "Tablet", value: 0 },
    ]);
    expect(a.hours).toHaveLength(24);
    expect(Math.max(...a.hours)).toBe(100);
    expect(a.hours.every((h) => Number.isInteger(h) && h >= 0 && h <= 100)).toBe(true);
    expect(a.alerts).toBeUndefined();

    const theirs = await other.client.get<Analytics>("/api/me/analytics?days=30");
    expect(theirs.body.totals).toMatchObject({ views: 1, scans: 1, clicks: 0 });
    expect(theirs.body.series).toHaveLength(30);
    expect((await page.client.get<Analytics>("/api/me/analytics?days=90")).body.series).toHaveLength(90);
    expect((await page.client.get<Analytics>("/api/me/analytics")).body.series).toHaveLength(7);
  });

  it("refuses other ranges, unknown parameters and visitors without a session", async () => {
    const page = await pageUser();
    expect((await page.client.get("/api/me/analytics?days=14")).status).toBe(400);
    expect((await page.client.get("/api/me/analytics?days=7&days=30")).status).toBe(400);
    expect((await page.client.get("/api/me/analytics?days=7&user=x")).status).toBe(400);
    expect((await new Client().get("/api/me/analytics?days=7")).status).toBe(401);
  });

  it("lists alerts per message for Gaadi Hatao pages", async () => {
    const car = await publishedPage("vehicle");
    await new Client().post(`/api/alerts/${car.slug}`, { message: 1 });
    await new Client().post(`/api/alerts/${car.slug}`, { message: 1 });
    const res = await car.client.get<Analytics>("/api/me/analytics?days=7");
    expect(res.body.alerts).toEqual(car.draft.vehicle!.messages.map((message, i) => ({ message, count: i === 1 ? 2 : 0 })));
  });

  it("roll-up is idempotent, keeps counts after the 90-day purge and gives the previous period for change", async () => {
    const page = await publishedPage("business", { links: LINKS });
    const today = shopDay();
    const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+05:30`);
    const hash = () => randomBytes(32);
    const base = { qrId: page.user.cardId, userId: page.user.id };
    const threeDaysAgo = addDays(today, -3);
    const tenDaysAgo = addDays(today, -10);
    await withSystem(async (tx) => {
      await tx.insert(scanEvents).values([
        { ...base, medium: "qr", visitorHash: hash(), deviceClass: "mobile", createdAt: at(threeDaysAgo) },
        { ...base, medium: "qr", visitorHash: hash(), deviceClass: "mobile", createdAt: at(threeDaysAgo, 20) },
        { ...base, medium: "nfc", visitorHash: hash(), deviceClass: "tablet", createdAt: at(threeDaysAgo) },
        ...Array.from({ length: 4 }, () => ({ ...base, medium: "qr" as const, visitorHash: hash(), deviceClass: "mobile" as const, createdAt: at(tenDaysAgo) })),
      ]);
      await tx.insert(linkEvents).values({ profileId: page.profileId, userId: page.user.id, linkId: "l1", kind: "website", visitorHash: hash(), createdAt: at(threeDaysAgo) });
    });

    await rollupAnalytics();
    await rollupAnalytics();
    const stats = await withSystem((tx) => tx.select().from(dailyStats).where(eq(dailyStats.userId, page.user.id)));
    const byDay = Object.fromEntries(stats.map((s) => [s.day, s]));
    expect(byDay[threeDaysAgo]).toMatchObject({ views: 3, visitors: 3, qrScans: 2, nfcTaps: 1, linkViews: 0, clicks: 1, alerts: 0 });
    expect(byDay[tenDaysAgo]).toMatchObject({ views: 4, qrScans: 4 });

    // The roll-up stays after the raw events are gone (simulate 91 days later by ageing them).
    await withSystem((tx) => tx.execute(sql`update scan_events set created_at = created_at - interval '120 days' where user_id = ${page.user.id}::uuid and created_at < now() - interval '9 days'`));
    const purged = await purgeEvents();
    expect(purged.scans).toBeGreaterThanOrEqual(4);
    const res = await page.client.get<Analytics>("/api/me/analytics?days=7");
    expect(res.body.totals).toMatchObject({ views: 3, scans: 2, taps: 1, clicks: 1, visitors: 3 });
    // Previous 7 days (from daily_stats): 4 scans → 2 now = -50 %.
    expect(res.body.change.scans).toBe(-50);
    expect(res.body.change.views).toBe(-25);
  });

  it("salt rotation keeps today's and yesterday's salts only", async () => {
    const today = shopDay();
    await withSystem((tx) =>
      tx
        .insert(dailySalts)
        .values([addDays(today, -1), addDays(today, -2), addDays(today, -5)].map((day) => ({ day, salt: randomBytes(32) })))
        .onConflictDoNothing(),
    );
    await rotateSalts();
    const days = (await withSystem((tx) => tx.select({ day: dailySalts.day }).from(dailySalts))).map((r) => r.day).sort();
    expect(days.every((d) => d >= addDays(today, -1))).toBe(true);
    expect(days).toContain(addDays(today, -1));
  });
});
