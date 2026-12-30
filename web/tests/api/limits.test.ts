import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { securityState } from "@/server/db/schema";
import { limiter } from "@/server/ratelimit";
import { circuitForced, countCircuit } from "@/server/security-state";
import { LIMITS } from "@/server/limits";
import { makeOwnerAccount, makeUserAccount, PASSWORD, uniqueEmail } from "../support/fixtures";
import { Client } from "../support/http";
import { waitForMail } from "../support/mailbox";

afterAll(async () => {
  await stopBoss();
});

describe("limits: rate limits answer 429 with Retry-After", () => {
  it("POST /api/auth/reset-token-valid allows 10 per IP per hour, then 429", async () => {
    const client = new Client();
    for (let i = 0; i < LIMITS.password.tokenCheckPerIpHour.points; i++) {
      const res = await client.post("/api/auth/reset-token-valid", { token: `nope-${i}` });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ valid: false });
    }
    const blocked = await client.post("/api/auth/reset-token-valid", { token: "nope" });
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(3600);
    expect(blocked.body).toMatchObject({ retryAfter });
    // Another network is not affected.
    expect((await new Client().post("/api/auth/reset-token-valid", { token: "nope" })).status).toBe(200);
  });

  it("robot checks (/api/pages/verify, /api/scan/verify) allow 30 per network per 10 minutes, then 429", async () => {
    const client = new Client();
    const points = LIMITS.turnstileChecksPerIp.points;
    for (let i = 0; i < points; i++) {
      const path = i % 2 === 0 ? "/api/pages/verify" : "/api/scan/verify";
      const body = i % 2 === 0 ? { slug: "some-page", turnstileToken: "fail-x" } : { turnstileToken: "fail-x" };
      expect((await client.post(path, body)).status, `check ${i + 1}`).toBe(400);
    }
    const blocked = await client.post("/api/pages/verify", { slug: "some-page", turnstileToken: "fail-x" });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await client.post("/api/scan/verify", { turnstileToken: "ok" })).status).toBe(429);
    expect((await new Client().post("/api/pages/verify", { slug: "some-page", turnstileToken: "fail-x" })).status).toBe(400);
  });

  it("the shared limiter counts, blocks and resets per key", async () => {
    const rule = { points: 3, duration: 60 };
    const l = limiter("test_unit_limiter", rule);
    const key = `k-${Date.now()}`;
    for (let i = 0; i < 3; i++) expect((await l.consume(key)).allowed).toBe(true);
    const over = await l.consume(key);
    expect(over.allowed).toBe(false);
    if (!over.allowed) expect(over.retryAfter).toBeGreaterThan(0);
    expect((await l.isOver(key)).over).toBe(true);
    await l.delete(key);
    expect((await l.isOver(key)).over).toBe(false);
    // Keys are stored hashed: the raw key never reaches the table.
    const raw = await withSystem((tx) => tx.execute<{ n: string }>(sql`select count(*) as n from rate_limits_app where key like ${`%${key}%`}`));
    expect(Number(raw.rows[0]!.n)).toBe(0);
  });
});

describe("limits: Turnstile is verified on the server", () => {
  const forgot = (client: Client, token?: string) =>
    client.post("/api/auth/request-password-reset", { email: uniqueEmail("nobody") }, { headers: token ? { "x-turnstile-token": token } : {} });

  it("forgot password without a token → 400 turnstile_required", async () => {
    const res = await forgot(new Client());
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "turnstile_required" });
  });

  it("a token Cloudflare rejects → 400", async () => {
    const res = await forgot(new Client(), "fail-token");
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "turnstile_required" });
  });

  it("a valid token → the usual answer", async () => {
    const res = await forgot(new Client(), "ok-token");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: true });
  });

  it("a forced circuit makes sign-in ask for Turnstile on the first try", async () => {
    await withSystem((tx) =>
      tx
        .insert(securityState)
        .values({ key: "sign_in", turnstileForcedUntil: sql`now() + interval '5 minutes'` })
        .onConflictDoUpdate({ target: securityState.key, set: { turnstileForcedUntil: sql`now() + interval '5 minutes'` } }),
    );
    try {
      const res = await new Client().post("/api/auth/sign-in/account", { email: uniqueEmail(), password: PASSWORD });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: "turnstile_required" });
      const withToken = await new Client().post("/api/auth/sign-in/account", { email: uniqueEmail(), password: PASSWORD, turnstileToken: "ok" });
      expect(withToken.status).toBe(401);
    } finally {
      await withSystem((tx) => tx.update(securityState).set({ turnstileForcedUntil: null }).where(eq(securityState.key, "sign_in")));
    }
  });
});

describe("limits: global failure circuit", () => {
  it("trips after the hourly threshold, forces Turnstile and emails the owner once", async () => {
    const owner = await makeOwnerAccount();
    const started = Date.now();
    expect(await circuitForced("signup")).toBe(false);
    for (let i = 0; i <= LIMITS.signup.globalPerHour.points; i++) await countCircuit("signup");
    expect(await circuitForced("signup")).toBe(true);
    const mail = await waitForMail(owner.email, "owner_circuit", { after: started });
    expect(mail.text).toContain("signup");
    // Clean up so later suites start with the circuit closed.
    await withSystem((tx) => tx.delete(securityState).where(eq(securityState.key, "signup")));
    await limiter("circuit_signup", LIMITS.signup.globalPerHour).delete("global");
  });
});

describe("limits: parallel requests", () => {
  it("20 parallel wrong passwords from one network check at most 3 before Turnstile", async () => {
    const user = await makeUserAccount("active");
    const client = new Client();
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) => client.post<{ code?: string }>("/api/auth/sign-in/account", { email: user.email, password: `wrong password number ${i}` })),
    );
    const statuses = answers.map((a) => `${a.status}${a.body.code ? `:${a.body.code}` : ""}`);
    expect(answers.filter((a) => a.status === 401).length, statuses.join(",")).toBeLessThanOrEqual(LIMITS.signIn.turnstileAfter);
    const rest = answers.filter((a) => a.status !== 401);
    expect(rest.every((a) => (a.status === 400 && a.body.code === "turnstile_required") || a.status === 429), statuses.join(",")).toBe(true);
  });
});

describe("limits: same-origin check on auth endpoints", () => {
  it("a cross-site POST is refused before Better Auth runs", async () => {
    const res = await new Client().post("/api/auth/sign-in/account", { email: uniqueEmail(), password: PASSWORD }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    const noOrigin = await new Client().post("/api/auth/sign-in/account", { email: uniqueEmail(), password: PASSWORD }, { origin: null });
    expect(noOrigin.status).toBe(403);
  });
});
