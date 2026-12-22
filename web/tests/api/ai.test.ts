import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prefill } from "@/lib/ai-prefill";
import { parseProfile } from "@/lib/profile-schema";
import type { Profile } from "@/lib/types";
import { applyCopy, deepseekCopy } from "@/server/ai/deepseek";
import { extractPage, FETCH_LIMITS, FetchRefused, isPublicAddress, readCapped, safeFetchHtml, type Hop, type Resolver, type Transport } from "@/server/ai/safe-fetch";
import { stopBoss } from "@/server/boss";
import { Client } from "../support/http";
import { onboard, pageUser, type ProfileState } from "../support/pages";

/**
 * Phase D, AI pre-fill (sec doc 6, D27): SSRF refusals of the website fetcher, the DeepSeek answer
 * handling, and POST /api/me/ai-prefill without a DeepSeek key (the test stack has none).
 */

afterAll(async () => {
  await stopBoss();
});

const PUBLIC_IP = "93.184.215.14";
const html = (body: string): Hop => ({ status: 200, location: null, contentType: "text/html; charset=utf-8", read: async () => body, discard: () => {} });
const redirect = (location: string): Hop => ({ status: 302, location, contentType: "text/html", read: async () => "", discard: () => {} });

/** DNS for the made-up hosts in these tests. */
const resolve: Resolver = async (host) => {
  const table: Record<string, string[]> = {
    "public.test": [PUBLIC_IP],
    "internal.test": ["10.20.30.40"],
    "metadata.test": ["169.254.169.254"],
    "mixed.test": [PUBLIC_IP, "127.0.0.1"],
    "v6.test": ["fd12:3456::1"],
  };
  const found = table[host];
  if (!found) throw new Error("ENOTFOUND");
  return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
};

async function refused(url: string, deps: { resolve?: Resolver; transport?: Transport } = {}) {
  try {
    await safeFetchHtml(url, deps);
  } catch (error) {
    expect(error).toBeInstanceOf(FetchRefused);
    return (error as FetchRefused).reason;
  }
  throw new Error(`${url} was fetched`);
}

describe("SSRF-safe website fetch", () => {
  it("refuses loopback, private, link-local, metadata, CGNAT, unique-local and mapped addresses without connecting", async () => {
    const transport = vi.fn<Transport>(async () => html("<title>should not happen</title>"));
    for (const url of [
      "https://127.0.0.1/",
      "https://10.0.0.1/",
      "https://192.168.1.10/",
      "https://172.16.5.4/",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/",
      "https://0.0.0.0/",
      "https://[::1]/",
      "https://[::ffff:127.0.0.1]/",
      "https://[fd00::1]/",
      "https://[fe80::1]/",
      "https://[64:ff9b::a00:1]/",
      "https://2130706433/",
      "https://0x7f.1/",
    ]) {
      expect(await refused(url, { resolve, transport }), url).toBe("address");
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses host names that resolve to private addresses, including mixed answers", async () => {
    const transport = vi.fn<Transport>(async () => html("x"));
    for (const host of ["internal.test", "metadata.test", "mixed.test", "v6.test"]) {
      expect(await refused(`https://${host}/`, { resolve, transport }), host).toBe("address");
    }
    expect(await refused("https://localhost/", { transport })).toBe("address");
    expect(await refused("https://nowhere.test/", { resolve, transport })).toBe("dns");
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses http, other ports and credentials in the URL", async () => {
    for (const url of ["http://public.test/", "https://public.test:8443/", "https://user:pass@public.test/", "ftp://public.test/", "file:///etc/passwd", "not a url"]) {
      expect(await refused(url, { resolve, transport: async () => html("x") }), url).toBe("url");
    }
  });

  it("checks every redirect again and connects only to the public first hop", async () => {
    for (const [target, reason] of [
      ["https://169.254.169.254/latest/meta-data/iam", "address"],
      ["https://internal.test/admin", "address"],
      ["https://[::1]:443/", "address"],
      ["http://public.test/", "url"],
      ["/../../", "redirects"],
    ] as const) {
      const transport = vi.fn<Transport>(async (url) => (url.hostname === "public.test" ? redirect(target) : html("leaked")));
      const reasonGot = await refused("https://public.test/start", { resolve, transport });
      if (reason === "redirects") {
        expect(reasonGot).toBe("redirects");
        expect(transport).toHaveBeenCalledTimes(FETCH_LIMITS.maxRedirects + 1);
      } else {
        expect(reasonGot, target).toBe(reason);
        expect(transport).toHaveBeenCalledTimes(1);
      }
      for (const call of transport.mock.calls) expect(call[1].address).toBe(PUBLIC_IP);
    }
  });

  it("follows up to 3 public redirects, pins the checked address and reads HTML only", async () => {
    let hops = 0;
    const transport: Transport = async (url, address) => {
      expect(address).toEqual({ address: PUBLIC_IP, family: 4 });
      hops++;
      return hops <= 3 ? redirect(`https://public.test/hop${hops}`) : html(`<title>Mehra &amp; Sons</title><meta name="description" content="Sweets since 1980"><p>Hello</p><script>evil()</script>${url.pathname}`);
    };
    const page = await safeFetchHtml("https://public.test/", { resolve, transport });
    expect(page.url).toBe("https://public.test/hop3");
    expect(extractPage(page.html)).toEqual({ title: "Mehra & Sons", description: "Sweets since 1980", text: "Mehra & Sons Hello /hop3" });

    expect(await refused("https://public.test/", { resolve, transport: async () => ({ ...html("{}"), contentType: "application/json" }) })).toBe("type");
    expect(await refused("https://public.test/", { resolve, transport: async () => ({ ...html("x"), status: 500 }) })).toBe("status");
  });

  it("caps the decompressed body at 1 MB (gzip bomb)", async () => {
    const bomb = gzipSync(Buffer.alloc(20 * 1024 * 1024, 0x61));
    const text = await readCapped(Readable.from([bomb]), "gzip", FETCH_LIMITS.maxBytes);
    expect(text.length).toBe(FETCH_LIMITS.maxBytes);
  });

  it("isPublicAddress accepts only public unicast", () => {
    expect(isPublicAddress(PUBLIC_IP)).toBe(true);
    expect(isPublicAddress("2606:4700::1111")).toBe(true);
    for (const ip of ["127.0.0.1", "10.1.1.1", "169.254.169.254", "100.100.100.200", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:10.0.0.1", "fc00::1", "2002:a00:1::", "not-an-ip"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
});

describe("DeepSeek answer handling", () => {
  const base = (): Profile => prefill(
    { kind: "business", slug: "x", name: "", category: "", tagline: "", about: "", initials: "", template: "centred", style: parseProfileStyle(), links: [], gallery: [], sections: {} },
    { website: "shop.example", whatsapp: "98765 43210" },
    "Mehra Sweets",
  );
  const reply = (content: unknown, status = 200) =>
    vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] }), { status }));

  it("uses only the text fields, cut to the editor caps; URLs always come from the user", async () => {
    const fetchImpl = reply({
      category: "Sweet shop",
      tagline: "T".repeat(200),
      about: "A".repeat(500),
      labels: { website: "See our menu", whatsapp: "Order on WhatsApp", maps: "ignored" },
      links: [{ url: "https://evil.example" }],
    });
    const copy = await deepseekCopy({ apiKey: "test-key", kind: "business", businessName: "Mehra Sweets", links: [{ kind: "website", value: "shop.example" }, { kind: "whatsapp", value: "98765 43210" }] }, fetchImpl);
    expect(copy).toEqual({ category: "Sweet shop", tagline: "T".repeat(60), about: "A".repeat(240), labels: { website: "See our menu", whatsapp: "Order on WhatsApp" } });
    const [, init] = fetchImpl.mock.calls[0]!;
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const result = applyCopy(base(), copy!);
    expect(result.links.map((l) => [l.label, l.url])).toEqual([
      ["See our menu", "shop.example"],
      ["Order on WhatsApp", "98765 43210"],
    ]);
    expect(parseProfile(result)).not.toBeNull();
  });

  it("returns null for errors, bad JSON and non-200 answers", async () => {
    const input = { apiKey: "k", kind: "business" as const, businessName: "x", links: [] };
    expect(await deepseekCopy(input, reply("not json"))).toBeNull();
    expect(await deepseekCopy(input, reply({ about: 42 }))).toBeNull();
    expect(await deepseekCopy(input, reply({}, 500))).toBeNull();
    expect(await deepseekCopy(input, vi.fn<typeof fetch>(async () => Promise.reject(new Error("offline"))))).toBeNull();
  });
});

function parseProfileStyle(): Profile["style"] {
  return {
    bgType: "solid",
    background: "#ffffff",
    gradientTo: "#e8ecf4",
    gradientAngle: 160,
    overlay: 45,
    headingSize: 50,
    avatarShape: "circle",
    avatarSize: 50,
    accent: "#0a0a0a",
    buttonSize: 45,
    radius: 100,
    buttonStyle: "outline",
    buttonBorder: 1,
    buttonShadow: "none",
    buttonAlign: "left",
    showIcons: true,
    spacing: 50,
    animate: true,
  };
}

describe("POST /api/me/ai-prefill", () => {
  type Reply = { profile: Profile; source: string; website: string; error?: string };

  it("without a DeepSeek key returns the deterministic pre-fill of the saved draft, and saves nothing", async () => {
    const page = await pageUser();
    expect((await page.client.post("/api/me/ai-prefill", { values: { website: "shop.example" } })).status).toBe(409);
    const draft = await onboard(page);
    const values = { website: "yourshop.in", whatsapp: "98765 43210", maps: "https://maps.app.goo.gl/abc" };
    const res = await page.client.post<Reply>("/api/me/ai-prefill", { values });
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("fallback");
    expect(res.body.website).toBe("skipped");
    expect(res.body.profile).toEqual(JSON.parse(JSON.stringify(prefill(draft, values, page.user.businessName))));
    expect((await page.client.get<ProfileState>("/api/me/profile")).body.draft).toEqual(draft);
  });

  it("validates the inputs", async () => {
    const page = await pageUser();
    await onboard(page);
    for (const body of [
      { values: {} },
      { values: { website: "   " } },
      { values: { website: "javascript:alert(1)" } },
      { values: { website: "x".repeat(301) } },
      { values: { facebook: "x" } },
      { values: { website: "x" }, base: {} },
    ]) {
      expect((await page.client.post("/api/me/ai-prefill", body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    expect((await new Client().post("/api/me/ai-prefill", { values: { website: "x" } })).status).toBe(401);
    expect((await page.client.post("/api/me/ai-prefill", { values: { website: "x" } }, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("allows 10 runs a day per user", async () => {
    const page = await pageUser();
    await onboard(page);
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await page.client.post("/api/me/ai-prefill", { values: { instagram: `@shop${i}` } })).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
