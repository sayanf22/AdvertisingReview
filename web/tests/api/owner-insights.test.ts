import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { download, makeProfile, scan, signedInOwner, stepUp, type OwnerSession } from "../support/cards";
import { makeUserAccount } from "../support/fixtures";
import { Client, SESSION_COOKIE } from "../support/http";

/**
 * The owner's insight screens (FEAT-003): platform traffic on Overview, one shop's details (account,
 * cards with their own numbers, page, traffic, sign-ins without IP addresses, history) and Live pages
 * with traffic and page health. Owner only; 404 for everyone else.
 */

afterAll(async () => {
  await stopBoss();
});

type Platform = {
  series: { label: string; views: number; clicks: number }[];
  totals: { views: number; qrScans: number; nfcTaps: number; linkViews: number; visitors: number; clicks: number; approxClicks: number };
  top: { userId: string; name: string; slug: string | null; views: number; visitors: number }[];
};
type Detail = {
  account: { id: string; email: string; status: string; displayName: string };
  cards: { publicId: string; status: string; switchedOff: boolean; batch: { code: string }; stats30: { scans: number; visitors: number } }[];
  page: { slug: string; publishedAt: string | null; publishedVersion: number; hasUnpublishedChanges: boolean; live: boolean; health: string[] } | null;
  signIns: { lastSignInAt: string | null; sessions: Record<string, unknown>[] };
  timeline: { at: string; action: string; by: string }[];
};
type Report = { totals: { views: number; visitors: number; scans: number; taps: number; clicks: number }; series: unknown[] };

/** An active shop with a published page. */
async function shop() {
  const user = await makeUserAccount("active", { phone: "+919876543210" });
  const profile = await makeProfile({ id: user.id, cardId: user.cardId, businessName: user.businessName });
  return { user, profile };
}

describe("owner insights: access", () => {
  it("answers 404 without a session, with a user session, and for ids that aren't a shop", async () => {
    const { user } = await shop();
    const signedIn = new Client();
    expect((await signedIn.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);
    expect(signedIn.cookies.has(SESSION_COOKIE)).toBe(true);
    const paths = ["/api/owner/analytics", `/api/owner/users/${user.id}`, `/api/owner/users/${user.id}/analytics`];
    for (const client of [new Client(), signedIn]) {
      for (const path of paths) expect((await client.get(path)).status, path).toBe(404);
    }

    const session = await signedInOwner();
    for (const path of [`/api/owner/users/${randomUUID()}`, `/api/owner/users/${session.owner.id}`, "/api/owner/users/not-a-uuid", `/api/owner/users/${randomUUID()}/analytics`]) {
      expect((await session.client.get(path)).status, path).toBe(404);
    }
    expect((await session.client.get(`/api/owner/users/${session.owner.id}/analytics`)).status).toBe(404);
    // Ranges: 7 or 30 for the platform, 7, 30 or 90 for one shop; nothing else.
    expect((await session.client.get("/api/owner/analytics?days=90")).status).toBe(400);
    expect((await session.client.get("/api/owner/analytics?days=7&extra=1")).status).toBe(400);
    expect((await session.client.get(`/api/owner/users/${user.id}/analytics?days=14`)).status).toBe(400);
    expect((await session.client.get(`/api/owner/users/${user.id}/analytics?days=90`)).status).toBe(200);
  });
});

describe("owner insights: numbers", () => {
  let session: OwnerSession;
  beforeAll(async () => {
    session = await signedInOwner();
    await stepUp(session);
  });

  it("scans and taps show up in the platform numbers, the shop's report and its card's numbers", async () => {
    const { user } = await shop();
    const before = (await session.client.get<Platform>("/api/owner/analytics?days=7")).body;

    // Three different people: two QR scans and one NFC tap.
    expect((await scan(`/q/${user.publicId}`)).status).toBe(302);
    expect((await scan(`/q/${user.publicId}`)).status).toBe(302);
    expect((await scan(`/t/${user.publicId}`)).status).toBe(302);

    const after = await session.client.get<Platform>("/api/owner/analytics?days=7");
    expect(after.status).toBe(200);
    expect(after.headers.get("cache-control")).toContain("no-store");
    const delta = (k: keyof Platform["totals"]) => after.body.totals[k] - before.totals[k];
    expect({ qr: delta("qrScans"), nfc: delta("nfcTaps"), views: delta("views"), visitors: delta("visitors") }).toEqual({ qr: 2, nfc: 1, views: 3, visitors: 3 });
    expect(after.body.series).toHaveLength(7);
    expect(after.body.totals.views).toBe(after.body.series.reduce((n, d) => n + d.views, 0));
    expect(after.body.totals.views).toBe(after.body.totals.qrScans + after.body.totals.nfcTaps + after.body.totals.linkViews);
    expect(after.body.top.length).toBeLessThanOrEqual(5);
    expect(after.body.top.map((t) => t.views)).toEqual([...after.body.top.map((t) => t.views)].sort((a, b) => b - a));
    const mine = after.body.top.find((t) => t.userId === user.id);
    if (mine) expect(mine).toMatchObject({ name: user.businessName, views: 3, visitors: 3 });
    expect((await session.client.get<Platform>("/api/owner/analytics")).body.series).toHaveLength(30);

    // The owner's view of the shop is exactly the report the shop sees.
    const owners = await session.client.get<Report>(`/api/owner/users/${user.id}/analytics?days=7`);
    expect(owners.status).toBe(200);
    expect(owners.body.totals).toMatchObject({ views: 3, scans: 2, taps: 1, visitors: 3 });
    const shopClient = new Client();
    expect((await shopClient.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);
    const own = await shopClient.get<Report>("/api/me/analytics?days=7");
    expect(own.status).toBe(200);
    expect(owners.body).toEqual(own.body);

    const detail = await session.client.get<Detail>(`/api/owner/users/${user.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.cards).toEqual([expect.objectContaining({ publicId: user.publicId, status: "active", switchedOff: false, stats30: { scans: 3, visitors: 3 } })]);
  });

  it("shop details: two cards after New card, the page, sign-ins with no IP address, and the timeline", async () => {
    const { user, profile } = await shop();
    const shopIp = "10.77.12.34";
    const shopClient = new Client(shopIp);
    expect((await shopClient.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);

    const issued = await download(session.client, "POST", `/api/owner/users/${user.id}/cards`, { count: 1 });
    expect(issued.status).toBe(200);

    const res = await session.client.get<Detail>(`/api/owner/users/${user.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const d = res.body;
    expect(d.account).toMatchObject({ id: user.id, email: user.email, status: "approved", displayName: user.businessName });
    expect(d.cards).toHaveLength(2);
    expect(d.cards.every((c) => c.status === "active" && !c.switchedOff)).toBe(true);
    expect(d.cards.map((c) => c.publicId)).toContain(user.publicId);
    expect(d.page).toMatchObject({ slug: profile.slug, publishedVersion: 1, hasUnpublishedChanges: false, live: true });
    expect(d.page!.health).toContain("No working buttons");

    expect(d.signIns.lastSignInAt).not.toBeNull();
    expect(d.signIns.sessions.length).toBeGreaterThanOrEqual(1);
    for (const s of d.signIns.sessions) expect(Object.keys(s).sort()).toEqual(["createdAt", "device", "expiresAt", "lastSeenAt"]);
    expect(d.signIns.sessions[0]!.device).toMatch(/ on /);

    const actions = d.timeline.map((t) => t.action);
    expect(actions).toContain("card.issue_for_account");
    expect(actions).toContain("user.sign_in");
    expect(d.timeline.find((t) => t.action === "card.issue_for_account")?.by).toBe("owner");
    expect(d.timeline.find((t) => t.action === "user.sign_in")?.by).toBe("shop");
    for (const t of d.timeline) expect(Object.keys(t).sort()).toEqual(["action", "at", "by"]);

    // Nothing about networks: no IP, no IP hash, no audit meta, no session token.
    const text = JSON.stringify(d);
    expect(text).not.toContain(shopIp);
    expect(text).not.toMatch(/"(ip|ipAddress|ipHash|ip_address|ip_hash|meta|token)"\s*:/);
  });

  it("Live pages: 30-day traffic, every card that isn't replaced, and page health", async () => {
    const { user } = await shop();
    expect((await scan(`/q/${user.publicId}`)).status).toBe(302);
    expect((await scan(`/t/${user.publicId}`)).status).toBe(302);
    const res = await session.client.get<{
      businesses: { userId: string; traffic30: { views: number; visitors: number }; cards: { publicId: string; status: string; switchedOff: boolean }[]; health: string[] }[];
    }>(`/api/owner/businesses?q=${encodeURIComponent(user.email)}`);
    expect(res.status).toBe(200);
    const page = res.body.businesses.find((b) => b.userId === user.id);
    expect(page).toBeDefined();
    expect(page!.traffic30).toEqual({ views: 2, visitors: 2 });
    expect(page!.cards).toEqual([{ publicId: user.publicId, status: "active", switchedOff: false }]);
    expect(page!.health).toContain("No working buttons");

    // A switched-off card is still listed, and says so.
    expect((await session.client.post(`/api/owner/codes/${user.publicId}/switch-off`)).status).toBe(200);
    const again = await session.client.get<{ businesses: { userId: string; cards: { publicId: string; status: string; switchedOff: boolean }[] }[] }>(
      `/api/owner/businesses?q=${encodeURIComponent(user.email)}`,
    );
    expect(again.body.businesses.find((b) => b.userId === user.id)?.cards).toEqual([{ publicId: user.publicId, status: "suspended", switchedOff: true }]);
  });
});
