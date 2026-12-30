import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { devices, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { fixture, freshIp, newContext } from "./support/helpers";

/**
 * Page weight of the landing page and a published QR Menu (plan.md D4), on a Pixel 7 profile with the
 * browser cache off, against the production build the stack runs (`next start`, no nginx). It records
 * every request through the DevTools protocol: bytes on the wire, resource type, Content-Encoding and
 * Cache-Control, once after the first load and again after scrolling to the end. For every same-origin
 * text resource it also fetches the identity bytes and computes gzip 6 and brotli 5 sizes, which is what
 * nginx sends in production (deploy/nginx/designtotap.conf). With PAGE_WEIGHT_OUT set, the numbers are
 * written there as JSON. On the menu it checks that every dish photo is the 320 px copy, that fewer
 * images load than there are dishes before scrolling, and that all images together stay under a budget.
 */

type Entry = {
  url: string;
  type: string;
  mimeType: string;
  status: number;
  encoding: string;
  cacheControl: string;
  requestHeaders: Record<string, string>;
  headerBytes: number;
  transferred?: number;
};

type Snapshot = {
  requests: number;
  bytes: number;
  imageRequests: number;
  imageBytes: number;
  mediaRequests: number;
  mediaBytes: number;
  mediaNames: string[];
};

/**
 * Bytes of all images on the 60-dish menu after scrolling to the end: 996,758 measured with the 320 px
 * copies (2,608,644 before them), plus 25% headroom.
 */
const MENU_MEDIA_BUDGET = 1_250_000;

const TEXT_KINDS: [string, RegExp][] = [
  ["html", /text\/html/],
  ["js", /javascript/],
  ["css", /text\/css/],
  ["json", /application\/json/],
  ["rsc", /text\/x-component/],
];

const lower = (headers: Record<string, unknown>) => Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
const pathOf = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};
const isMedia = (e: Entry) => new URL(e.url).pathname.startsWith("/media/");

function snapshot(entries: Entry[]): Snapshot {
  const done = entries.filter((e) => e.transferred !== undefined);
  const images = done.filter((e) => e.type === "Image");
  const media = done.filter(isMedia);
  const sum = (list: Entry[]) => list.reduce((n, e) => n + (e.transferred ?? 0), 0);
  return {
    requests: done.length,
    bytes: sum(done),
    imageRequests: images.length,
    imageBytes: sum(images),
    mediaRequests: media.length,
    mediaBytes: sum(media),
    mediaNames: media.map((e) => new URL(e.url).pathname.slice("/media/".length)),
  };
}

function resourceClass(e: Entry) {
  const p = new URL(e.url).pathname;
  if (e.type === "Document") return "document";
  if (p.startsWith("/_next/static/")) return "/_next/static";
  if (p.startsWith("/media/")) return "/media";
  return "other";
}

/** Records every request of `page` until the returned function is called. */
async function record(context: BrowserContext, page: Page) {
  const entries = new Map<string, Entry>();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const requestHeaders = new Map<string, Record<string, string>>();
  cdp.on("Network.requestWillBeSent", (e) => {
    if (e.request.method === "GET") requestHeaders.set(e.requestId, lower(e.request.headers));
  });
  cdp.on("Network.responseReceived", (e) => {
    if (!/^https?:/.test(e.response.url)) return;
    const headers = lower(e.response.headers);
    entries.set(e.requestId, {
      url: e.response.url,
      type: e.type,
      mimeType: e.response.mimeType,
      status: e.response.status,
      encoding: headers["content-encoding"] ?? "",
      cacheControl: headers["cache-control"] ?? "",
      requestHeaders: requestHeaders.get(e.requestId) ?? {},
      headerBytes: e.response.encodedDataLength,
    });
  });
  cdp.on("Network.loadingFinished", (e) => {
    const entry = entries.get(e.requestId);
    if (entry) entry.transferred = e.encodedDataLength;
  });
  return () => [...entries.values()];
}

/** Identity bytes of each same-origin text resource, and what gzip 6 and brotli 5 make of them. */
async function compression(context: BrowserContext, entries: Entry[], origin: string) {
  const rows = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const kind = TEXT_KINDS.find(([, re]) => re.test(e.mimeType))?.[0];
    if (!kind || new URL(e.url).origin !== origin || e.transferred === undefined || e.status !== 200) continue;
    if (Object.keys(e.requestHeaders).length === 0 || seen.has(e.url)) continue;
    seen.add(e.url);
    const headers: Record<string, string> = { ...e.requestHeaders, "accept-encoding": "identity" };
    for (const h of ["host", "connection", "content-length", "cookie"]) delete headers[h];
    const res = await context.request.get(e.url, { headers, maxRedirects: 0 });
    const body = await res.body();
    rows.push({
      path: pathOf(e.url),
      kind,
      identity: body.length,
      sentByNext: Math.max(0, e.transferred - e.headerBytes),
      sentEncoding: e.encoding || "identity",
      gzip6: gzipSync(body, { level: 6 }).length,
      brotli5: brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length,
    });
  }
  const totals: Record<string, { files: number; identity: number; sentByNext: number; gzip6: number; brotli5: number; sentEncodings: string[] }> = {};
  for (const r of rows) {
    const t = (totals[r.kind] ??= { files: 0, identity: 0, sentByNext: 0, gzip6: 0, brotli5: 0, sentEncodings: [] });
    t.files++;
    t.identity += r.identity;
    t.sentByNext += r.sentByNext;
    t.gzip6 += r.gzip6;
    t.brotli5 += r.brotli5;
    if (!t.sentEncodings.includes(r.sentEncoding)) t.sentEncodings.push(r.sentEncoding);
  }
  return { rows, totals };
}

function cacheTable(entries: Entry[]) {
  const table: Record<string, Record<string, number>> = {};
  for (const e of entries) {
    const row = (table[resourceClass(e)] ??= {});
    const value = e.cacheControl || "(none)";
    row[value] = (row[value] ?? 0) + 1;
  }
  return table;
}

test("page weight of the landing page and a published menu with 60 dish photos", async ({ browser, baseURL }) => {
  test.setTimeout(300_000);
  const shop = fixture<{ slug: string; dishes: number }>("menu-page", "60");
  const origin = new URL(baseURL!).origin;
  const out: Record<string, unknown> = { measuredAt: new Date().toISOString(), device: "Pixel 7", cache: "disabled", dishes: shop.dishes, targets: {} };
  const targets = out.targets as Record<string, unknown>;

  for (const [name, url] of [
    ["landing", "/"],
    ["menu page", `/p/${shop.slug}`],
  ] as const) {
    const { context, page, cspErrors } = await newContext(browser, freshIp(), { ...devices["Pixel 7"] });
    const entries = await record(context, page);
    const res = await page.goto(url, { waitUntil: "networkidle" });
    expect(res?.status()).toBe(200);
    const initial = snapshot(entries());

    let last = -1;
    for (let i = 0; i < 400; i++) {
      const y = await page.evaluate(() => {
        window.scrollBy(0, innerHeight);
        return scrollY;
      });
      await page.waitForTimeout(200);
      if (y <= last) break;
      last = y;
    }
    await page.waitForLoadState("networkidle");
    const all = entries();
    const scrolled = snapshot(all);

    targets[name] = { url, initial, scrolled, compression: await compression(context, all, origin), cacheControl: cacheTable(all), cspErrors };
    expect(cspErrors).toEqual([]);
    if (name === "menu page") {
      // Dish photos come as the 320 px copy (srcset), the logo at full size, and only what is near the
      // screen loads before scrolling.
      const logo = (await page.locator('img[alt$=" logo"]').first().getAttribute("src"))!.slice("/media/".length);
      const dishNames = scrolled.mediaNames.filter((n) => n !== logo);
      expect(dishNames).toHaveLength(shop.dishes);
      for (const n of dishNames) expect(n).toMatch(/^[0-9a-f-]{36}-320\.webp$/);
      expect(initial.mediaRequests).toBeLessThan(shop.dishes);
      expect(scrolled.mediaBytes).toBeLessThan(MENU_MEDIA_BUDGET);
    }
    const media = (s: Snapshot) => `${s.mediaRequests} media (${(s.mediaBytes / 1024).toFixed(1)} KB)`;
    console.log(
      `[page-weight] ${name}: initial ${initial.requests} requests ${(initial.bytes / 1024).toFixed(1)} KB, images ${(initial.imageBytes / 1024).toFixed(1)} KB, ${media(initial)}; ` +
        `scrolled ${scrolled.requests} requests ${(scrolled.bytes / 1024).toFixed(1)} KB, images ${(scrolled.imageBytes / 1024).toFixed(1)} KB, ${media(scrolled)}`,
    );
    await context.close();
  }

  const file = process.env.PAGE_WEIGHT_OUT;
  if (file) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`, "utf8");
  }
});
