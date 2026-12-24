import { eq, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { formatCardCode, formatId } from "@/lib/codes";
import { stopBoss } from "@/server/boss";
import { cleanupPrintFiles } from "@/server/cards/batches";
import { hmac, safeEqual } from "@/server/crypto";
import { withSystem } from "@/server/db/context";
import { printFiles, scanEvents } from "@/server/db/schema";
import { clearScanCheck, scanCheckRequired } from "@/server/scan/unknown-ids";
import {
  cardRow,
  download,
  enterCode,
  makeCard,
  makeProfile,
  readPrintFile,
  scan,
  signedInOwner,
  stepUp,
  waitForBatch,
  type OwnerSession,
} from "../support/cards";
import { makeUserAccount } from "../support/fixtures";
import { Client, freshIp } from "../support/http";
import { expectNoLeaks } from "../support/leaks";

afterAll(async () => {
  await stopBoss();
});

const appUrl = () => inject("stack").baseUrl;
const secrets: string[] = [];

type BatchBody = {
  id: string;
  code: string;
  status: string;
  size: number;
  printFile: { state: string; expiresAt: string | null; downloadedAt: string | null };
  counts: Record<string, number>;
  preview: string[];
};

async function newBatch(session: OwnerSession, count: number, name = "Test batch") {
  const res = await session.client.post<{ id: string; code: string; status: string }>("/api/owner/batches", { name, count });
  expect(res.status).toBe(202);
  expect(res.body).toMatchObject({ code: expect.stringMatching(/^B-\d{4}$/), status: "generating" });
  return res.body;
}

/** Every response body text the console can show, to check no card code is in any of them. */
async function consoleTexts(session: OwnerSession, batchId: string) {
  const paths = ["/api/owner/batches", `/api/owner/batches/${batchId}`, `/api/owner/codes?batch=${batchId}&limit=100`, "/api/owner/overview", "/api/owner/audit?limit=200"];
  const texts: string[] = [];
  for (const path of paths) {
    const res = await session.client.get(path);
    expect(res.status, path).toBe(200);
    texts.push(JSON.stringify(res.body));
  }
  const csv = await download(session.client, "GET", `/api/owner/batches/${batchId}/export`);
  texts.push(new TextDecoder().decode(csv.bytes));
  return texts;
}

describe("cards: batches and the one-time print file", () => {
  let session: OwnerSession;
  beforeAll(async () => {
    session = await signedInOwner();
  });

  it("refuses bad batch input", async () => {
    for (const body of [{ name: "x", count: 0 }, { name: "x", count: 5001 }, { name: "", count: 5 }, { name: "x", count: 5, extra: 1 }, { name: "x".repeat(61), count: 5 }]) {
      expect((await session.client.post("/api/owner/batches", body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("creates a 10-card batch; the worker builds the print file; download needs step-up, works once, cards go in stock", async () => {
    const created = await newBatch(session, 10);
    const ready = (await waitForBatch(session.client, created.id)) as unknown as BatchBody;
    expect(ready).toMatchObject({ size: 10, status: "ready", counts: { generated: 10 } });
    expect(ready.preview).toHaveLength(8);
    expect(ready.printFile.state).toBe("ready");

    const list = await session.client.get<{ batches: BatchBody[] }>("/api/owner/batches");
    const listed = list.body.batches.find((b) => b.id === created.id)!;
    expect(listed.preview).toHaveLength(3);

    // Sensitive: no fresh authenticator code yet.
    const noStepUp = await download(session.client, "POST", `/api/owner/batches/${created.id}/print-file`);
    expect(noStepUp.status).toBe(403);
    expect(JSON.parse(new TextDecoder().decode(noStepUp.bytes))).toMatchObject({ code: "step_up_required" });

    await stepUp(session);
    const file = await download(session.client, "POST", `/api/owner/batches/${created.id}/print-file`);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/zip");
    expect(file.headers.get("content-disposition")).toBe(`attachment; filename="${created.code}-print-file.zip"`);
    expect(file.headers.get("cache-control")).toBe("no-store");

    const printed = readPrintFile(file.bytes);
    expect(printed.names.sort()).toEqual([`${created.code}-cards.pdf`, `${created.code}-codes.csv`]);
    expect(printed.header).toEqual(["Printed ID", "QR link", "NFC link", "Card code"]);
    expect(printed.rows).toHaveLength(10);
    for (const row of printed.rows) {
      const id = row.printedId.replace(/-/g, "").slice(2);
      expect(row.printedId).toBe(formatId(id));
      expect(row.qrLink).toBe(`${appUrl()}/q/${id}`);
      expect(row.nfcLink).toBe(`${appUrl()}/t/${id}`);
      expect(row.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    }
    const pdf = await PDFDocument.load(printed.pdf);
    expect(pdf.getPageCount()).toBe(20);

    // Exactly once.
    const again = await download(session.client, "POST", `/api/owner/batches/${created.id}/print-file`);
    expect(again.status).toBe(410);

    const after = (await waitForBatch(session.client, created.id, "downloaded")) as unknown as BatchBody;
    expect(after.counts).toMatchObject({ in_stock: 10 });
    expect(await withSystem((tx) => tx.select().from(printFiles).where(eq(printFiles.batchId, created.id)))).toHaveLength(0);

    // The database keeps only HMAC(CARD_PEPPER, publicId:code).
    const codes = printed.rows.map((r) => ({ id: r.printedId.replace(/-/g, "").slice(2), code: r.code.replace("-", "") }));
    for (const c of codes) {
      const row = await cardRow(c.id);
      expect(row.status).toBe("in_stock");
      expect(safeEqual(row.cardCodeHmac, hmac("pepper", c.id, c.code))).toBe(true);
    }

    // No console answer, export or log line ever contains a card code.
    const texts = (await consoleTexts(session, created.id)).join("\n");
    for (const c of codes) {
      expect(texts).not.toContain(c.code);
      expect(texts).not.toContain(formatCardCode(c.code));
    }
    secrets.push(...codes.map((c) => c.code), ...codes.map((c) => formatCardCode(c.code)));
  });

  it("export list (step-up): printed ID, QR link, NFC link and status", async () => {
    const created = await newBatch(session, 3, "Export batch");
    await waitForBatch(session.client, created.id);
    const fresh = await signedInOwner();
    expect((await download(fresh.client, "GET", `/api/owner/batches/${created.id}/export`)).status).toBe(403);
    const csv = await download(session.client, "GET", `/api/owner/batches/${created.id}/export`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const lines = new TextDecoder().decode(csv.bytes).trim().split("\n");
    expect(lines[0]).toBe('"Printed ID","QR link","NFC link","Status"');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/^"AR-[0-9A-Z-]{14}","http:\/\/localhost:3100\/q\/[0-9A-Z]{12}","http:\/\/localhost:3100\/t\/[0-9A-Z]{12}","generated"$/);
  });

  it("a print file not downloaded within 24 hours is gone; re-issue (step-up) makes a new one", async () => {
    const created = await newBatch(session, 4, "Expiry batch");
    await waitForBatch(session.client, created.id);
    await withSystem((tx) => tx.update(printFiles).set({ expiresAt: sql`now() - interval '1 minute'` }).where(eq(printFiles.batchId, created.id)));
    const gone = await download(session.client, "POST", `/api/owner/batches/${created.id}/print-file`);
    expect(gone.status).toBe(410);
    expect(JSON.parse(new TextDecoder().decode(gone.bytes))).toMatchObject({ state: "expired" });
    expect(await cleanupPrintFiles()).toBeGreaterThanOrEqual(1);

    const fresh = await signedInOwner();
    expect((await fresh.client.post(`/api/owner/batches/${created.id}/reissue-codes`)).status).toBe(403);
    const re = await session.client.post(`/api/owner/batches/${created.id}/reissue-codes`);
    expect(re.status).toBe(202);
    expect(re.body).toEqual({ ok: true, status: "generating", cards: 4 });
    await waitForBatch(session.client, created.id);
    const file = await download(session.client, "POST", `/api/owner/batches/${created.id}/print-file`);
    expect(file.status).toBe(200);
    expect(readPrintFile(file.bytes).rows).toHaveLength(4);
  });

  it("re-issue gives the unsold cards new codes; a sold card keeps its code; old codes stop working", async () => {
    const created = await newBatch(session, 3, "Re-issue batch");
    await waitForBatch(session.client, created.id);
    const first = readPrintFile((await download(session.client, "POST", `/api/owner/batches/${created.id}/print-file`)).bytes).rows;
    const id = (r: { printedId: string }) => r.printedId.replace(/-/g, "").slice(2);
    const [kept, renewed] = [first[0]!, first[1]!];
    expect((await session.client.post("/api/staff/sell", { publicId: kept.printedId })).status).toBe(200);

    expect((await session.client.post(`/api/owner/batches/${created.id}/reissue-codes`)).status).toBe(202);
    await waitForBatch(session.client, created.id);
    const second = readPrintFile((await download(session.client, "POST", `/api/owner/batches/${created.id}/print-file`)).bytes).rows;
    expect(second.map(id).sort()).toEqual(first.slice(1).map(id).sort());
    const renewedNow = second.find((r) => id(r) === id(renewed))!;
    expect(renewedNow.code).not.toBe(renewed.code);
    expect((await cardRow(id(renewed))).cardCodeVersion).toBe(2);
    secrets.push(...first.map((r) => r.code), ...second.map((r) => r.code));

    // The sold card still takes its original code.
    expect((await enterCode(new Client(), id(kept), kept.code)).status).toBe(200);
    // The re-issued card, once sold, refuses the old code and takes the new one.
    expect((await session.client.post("/api/staff/sell", { publicId: id(renewed) })).status).toBe(200);
    const old = await enterCode(new Client(), id(renewed), renewed.code);
    expect(old.status).toBe(400);
    expect(old.body.error).toMatch(/doesn't match this card/);
    expect((await enterCode(new Client(), id(renewed), renewedNow.code)).status).toBe(200);
  });

  it("sell: In stock → Sold once (printed form accepted), audited; other states refused; my recent sales", async () => {
    const stock = await makeCard("in_stock");
    const sold = await session.client.post<{ ok: true; card: { publicId: string; status: string; soldAt: string } }>("/api/staff/sell", {
      publicId: formatId(stock.publicId).toLowerCase(),
    });
    expect(sold.status).toBe(200);
    expect(sold.body.card).toMatchObject({ publicId: stock.publicId, status: "sold" });
    const row = await cardRow(stock.publicId);
    expect(row).toMatchObject({ status: "sold", soldBy: session.owner.id });

    const again = await session.client.post("/api/staff/sell", { publicId: stock.publicId });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: "Already sold.", status: "sold" });
    const generated = await makeCard("generated");
    expect((await session.client.post("/api/staff/sell", { publicId: generated.publicId })).status).toBe(409);
    expect((await session.client.post("/api/staff/sell", { publicId: "AR-0000-0000-0000" })).body).toEqual({ error: "No card with this ID." });
    expect((await session.client.post("/api/staff/sell", { publicId: "not an id" })).status).toBe(404);

    const recent = await session.client.get<{ sales: { publicId: string }[] }>("/api/owner/sales/recent");
    expect(recent.status).toBe(200);
    expect(recent.body.sales[0]!.publicId).toBe(stock.publicId);
    expect(recent.body.sales.length).toBeLessThanOrEqual(6);

    const audits = await session.client.get<{ entries: { action: string; target: string; actor: { id: string } }[] }>("/api/owner/audit?limit=20");
    expect(audits.body.entries.find((e) => e.action === "card.sell" && e.target === `qr:${stock.publicId}`)?.actor.id).toBe(session.owner.id);
  });
});

describe("cards: /q and /t scans", () => {
  const setupOf = (id: string) => `${appUrl()}/setup/${id}`;

  async function scanCount(qrId: string) {
    const rows = await withSystem((tx) => tx.select().from(scanEvents).where(eq(scanEvents.qrId, qrId)));
    return rows;
  }

  it("every card that doesn't open a page answers the same 302 to /setup/{id}, no-store", async () => {
    const cases = await Promise.all([
      makeCard("generated"),
      makeCard("in_stock"),
      makeCard("sold"),
      makeCard("held"),
      makeCard("retired"),
      makeUserAccount("pending").then((u) => ({ publicId: u.publicId })),
      makeUserAccount("approved").then((u) => ({ publicId: u.publicId })),
      makeUserAccount("suspended").then((u) => ({ publicId: u.publicId })),
      makeUserAccount("active").then(async (u) => {
        await makeProfile({ id: u.id, cardId: u.cardId, businessName: u.businessName }, { published: false });
        return { publicId: u.publicId };
      }),
      Promise.resolve({ publicId: "0123456789AB" }),
    ]);
    for (const c of cases) {
      for (const prefix of ["/q/", "/t/"]) {
        const res = await scan(`${prefix}${c.publicId}`);
        expect(res.status, `${prefix}${c.publicId}`).toBe(302);
        expect(res.location).toBe(setupOf(c.publicId));
        expect(res.headers.get("cache-control")).toBe("no-store");
        // The same marker for all of them, unknown ids included (/setup uses it to count a scan once).
        expect(res.headers.get("set-cookie")).toMatch(
          new RegExp(`^dtt_uk=\\d+-[A-Za-z0-9_-]{43}; Path=/setup/${c.publicId}; Max-Age=30; SameSite=Lax; HttpOnly$`),
        );
      }
    }
  });

  it("an active, published card opens its page; the target comes from the database only", async () => {
    const user = await makeUserAccount("active");
    const profile = await makeProfile({ id: user.id, cardId: user.cardId, businessName: user.businessName });
    const res = await scan(`/q/${user.publicId}`, { headers: { "x-forwarded-host": "evil.example", forwarded: "host=evil.example" } });
    expect(res.status).toBe(302);
    expect(res.location).toBe(`${appUrl()}/p/${profile.slug}`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const [source, ...marks] = res.headers.getSetCookie();
    expect(source).toBe("dtt_src=qr; Path=/api/events; Max-Age=60; SameSite=Lax; HttpOnly");
    // The page marker that lets this scan past the unknown page address limit (tracking.test.ts).
    expect(marks.map((c) => /^dtt_pg=[^;]+; Path=([^;]+);/.exec(c)?.[1])).toEqual([`/p/${profile.slug}`, `/go/${profile.slug}`, `/api/alerts/${profile.slug}`]);
    // Typed forms resolve to the same card; NFC parameters are ignored.
    expect((await scan(`/q/${formatId(user.publicId).toLowerCase()}`)).location).toBe(`${appUrl()}/p/${profile.slug}`);
    const tap = await scan(`/t/${user.publicId}?picc_data=00&cmac=11`);
    expect(tap.location).toBe(`${appUrl()}/p/${profile.slug}`);
    expect(tap.headers.get("set-cookie")).toContain("dtt_src=nfc");
    // Not an id at all.
    for (const bad of ["/q/abc", "/q/0123456789ABCDEF", `/q/${"Z".repeat(11)}U`]) expect((await scan(bad)).status, bad).toBe(404);
  });

  it("counts real scans only: GET, no prefetch, no bots, once per visitor per 30 s, QR and NFC apart", async () => {
    const user = await makeUserAccount("active");
    await makeProfile({ id: user.id, cardId: user.cardId, businessName: user.businessName });
    const ip = freshIp();
    const path = `/q/${user.publicId}`;

    await scan(path, { ip });
    await scan(path, { ip }); // same visitor again within 30 s
    expect(await scanCount(user.cardId)).toHaveLength(1);

    await scan(path, { ip, method: "HEAD" });
    await scan(path, { ip: freshIp(), headers: { "sec-purpose": "prefetch;prerender" } });
    await scan(path, { ip: freshIp(), headers: { purpose: "prefetch" } });
    for (const ua of ["WhatsApp/2.24.1 A", "facebookexternalhit/1.1", "TelegramBot (like TwitterBot)", "curl/8.5.0", "DesigntotapUptime/1.0", ""]) {
      const res = await scan(path, { ip: freshIp(), ua });
      expect(res.status).toBe(302);
    }
    expect(await scanCount(user.cardId)).toHaveLength(1);

    await scan(path, { ip: freshIp(), ua: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Safari/604.1" });
    await scan(`/t/${user.publicId}`, { ip: freshIp(), ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36" });
    const rows = await scanCount(user.cardId);
    expect(rows.map((r) => [r.medium, r.deviceClass]).sort()).toEqual([
      ["nfc", "desktop"],
      ["qr", "mobile"],
      ["qr", "tablet"],
    ]);
    expect(rows.every((r) => r.userId === user.id && r.visitorHash.length === 32)).toBe(true);

    // An active card without a published page is counted too (it shows "Coming soon").
    const unpublished = await makeUserAccount("active");
    await makeProfile({ id: unpublished.id, cardId: unpublished.cardId, businessName: unpublished.businessName }, { published: false });
    await scan(`/q/${unpublished.publicId}`);
    expect(await scanCount(unpublished.cardId)).toHaveLength(1);
    // Other states are not.
    const stock = await makeCard("in_stock");
    await scan(`/q/${stock.publicId}`);
    expect(await withSystem((tx) => tx.select().from(scanEvents).where(eq(scanEvents.qrId, stock.id)))).toHaveLength(0);
  });

  it("unknown ids: 20 per network in 10 min, then the check; 60 → 429", async () => {
    const ip = freshIp();
    const unknown = (i: number) => `/q/${String(i).padStart(4, "0")}ZZZZZZZZ`;
    for (let i = 0; i < 19; i++) expect((await scan(unknown(i), { ip })).status).toBe(302);
    expect(await scanCheckRequired(ip)).toBe(false);
    expect((await scan(unknown(19), { ip })).status).toBe(302);
    expect(await scanCheckRequired(ip)).toBe(true);

    // Passing Turnstile clears the soft counter.
    const client = new Client(ip);
    expect((await client.post("/api/scan/verify", { turnstileToken: "fail-x" })).status).toBe(400);
    expect((await client.post("/api/scan/verify", { turnstileToken: "ok" })).body).toEqual({ ok: true });
    expect(await scanCheckRequired(ip)).toBe(false);

    for (let i = 20; i < 60; i++) expect((await scan(unknown(i), { ip })).status).toBe(302);
    const blocked = await scan(unknown(60), { ip });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(blocked.headers.get("cache-control")).toBe("no-store");
    // Known cards from that network still work.
    const stock = await makeCard("in_stock");
    expect((await scan(`/q/${stock.publicId}`, { ip })).status).toBe(302);
    await clearScanCheck(ip);
  });

  it("a browser that follows /q to /setup counts each unknown id once: the check at 20, the hard stop at 60", async () => {
    const ip = freshIp();
    const browser = new Client(ip);
    const unknown = (i: number) => `${String(i).padStart(4, "0")}YYYYYYYY`;
    const open = async (i: number) => {
      const res = await browser.get(`/q/${unknown(i)}`);
      if (res.status !== 302) return { status: res.status, html: "" };
      expect(res.headers.get("location")).toBe(setupOf(unknown(i)));
      const page = await browser.get<string>(`/setup/${unknown(i)}`);
      expect(page.status).toBe(200);
      return { status: res.status, html: page.body };
    };
    for (let i = 0; i < 19; i++) {
      const { status, html } = await open(i);
      expect(status).toBe(302);
      expect(html).toContain("This code isn");
      expect(html).not.toContain("Quick check");
    }
    expect(await scanCheckRequired(ip)).toBe(false);
    expect((await open(19)).html).toContain("Quick check");

    await clearScanCheck(ip);
    for (let i = 20; i < 60; i++) {
      expect((await open(i)).status).toBe(302);
      if (await scanCheckRequired(ip)) await clearScanCheck(ip);
    }
    expect((await open(60)).status).toBe(429);
    await clearScanCheck(ip);

    // /setup opened directly, or with a forged marker, counts every unknown id itself.
    const direct = new Client();
    direct.cookies.set("dtt_uk", `${Math.floor(Date.now() / 1000) + 30}-${"A".repeat(43)}`);
    for (let i = 0; i < 20; i++) expect((await direct.get(`/setup/${unknown(100 + i)}`)).status).toBe(200);
    expect(await scanCheckRequired(direct.ip)).toBe(true);
    await clearScanCheck(direct.ip);
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks(secrets);
    // Card codes never reach the job table either (job data holds batch ids only).
    const jobs = await withSystem((tx) => tx.execute<{ data: unknown }>(sql`select data from pgboss.job where name like 'batch.%'`));
    for (const job of jobs.rows) expect(Object.keys(job.data as object)).toEqual(["batchId"]);
  });
});
