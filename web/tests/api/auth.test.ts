import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { auditLog, claims, qrCodes, sessions, users } from "@/server/db/schema";
import { makeOwnerAccount, makeUserAccount, PASSWORD, uniqueEmail } from "../support/fixtures";
import { Client, PENDING_COOKIE, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { waitForMail } from "../support/mailbox";

afterAll(async () => {
  await stopBoss();
});

const GENERIC = { error: "Email or password is incorrect." };
const secrets: string[] = [];

const signIn = (client: Client, email: string, password: string, extra: Record<string, unknown> = {}) =>
  client.post("/api/auth/sign-in/account", { email, password, ...extra });

/** A 6-digit code that is not `code`. */
const otherCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("auth: sign-in shows the account state only after the right password", () => {
  it("waiting for approval → pending, no session", async () => {
    const user = await makeUserAccount("pending");
    secrets.push(user.email, user.password);
    const client = new Client();
    const res = await signIn(client, user.email, user.password);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: "pending", email: user.email });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(client.cookies.has(PENDING_COOKIE)).toBe(false);
    const wrong = await signIn(new Client(), user.email, "wrong password but long enough");
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(GENERIC);
  });

  it("suspended → blocked, no session", async () => {
    const user = await makeUserAccount("suspended");
    secrets.push(user.email);
    const client = new Client();
    const res = await signIn(client, user.email, user.password);
    expect(res.body).toEqual({ state: "blocked", email: user.email });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("approved without the code → needs-code and a short pending cookie, no session", async () => {
    const user = await makeUserAccount("approved");
    secrets.push(user.email, user.approvalCode!);
    const client = new Client();
    const res = await signIn(client, user.email, user.password);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: "needs-code", email: user.email });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
    const pending = res.headers.getSetCookie().find((c) => c.startsWith(`${PENDING_COOKIE}=`))!;
    expect(pending).toMatch(/HttpOnly/i);
    expect(pending).toMatch(/SameSite=Strict/i);
    expect(pending).toMatch(/Max-Age=900/i);
    expect((await client.get("/api/auth/get-session")).body).toBeNull();
  });

  it("active → full session", async () => {
    const user = await makeUserAccount("active");
    secrets.push(user.email);
    const client = new Client();
    const res = await signIn(client, user.email, user.password);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, email: user.email });
    const session = await client.get<{ user: { email: string; role: string } }>("/api/auth/get-session");
    expect(session.body.user).toMatchObject({ email: user.email, role: "user" });
  });

  it("an owner account can't sign in on the user form", async () => {
    const owner = await makeOwnerAccount();
    secrets.push(owner.email, owner.password);
    const res = await signIn(new Client(), owner.email, owner.password);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(GENERIC);
  });
});

describe("auth: approval code", () => {
  it("can't be used without the password step", async () => {
    const user = await makeUserAccount("approved");
    secrets.push(user.approvalCode!);
    const res = await new Client().post("/api/auth/verify-approval", { code: user.approvalCode });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Please sign in again." });
  });

  it("5 wrong codes kill it; a 6th try and even the right code are refused", async () => {
    const user = await makeUserAccount("approved");
    secrets.push(user.approvalCode!);
    const client = new Client();
    await signIn(client, user.email, user.password);
    const wrong = otherCode(user.approvalCode!);
    for (let i = 1; i <= 4; i++) {
      const res = await client.post("/api/auth/verify-approval", { code: wrong });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: `That code isn't right. ${5 - i} ${5 - i === 1 ? "try" : "tries"} left.` });
    }
    const fifth = await client.post("/api/auth/verify-approval", { code: wrong });
    expect(fifth.body).toEqual({ error: "Too many wrong tries. Send a new code.", dead: true });
    const sixth = await client.post("/api/auth/verify-approval", { code: wrong });
    expect(sixth.body).toMatchObject({ dead: true });
    const right = await client.post("/api/auth/verify-approval", { code: user.approvalCode });
    expect(right.status).toBe(400);
    expect(right.body).toMatchObject({ dead: true });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("an expired code is refused", async () => {
    const user = await makeUserAccount("approved", { codeExpiresAt: new Date(Date.now() - 60_000) });
    secrets.push(user.approvalCode!);
    const client = new Client();
    await signIn(client, user.email, user.password);
    const res = await client.post("/api/auth/verify-approval", { code: user.approvalCode });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "This code has expired. Send a new one.", dead: true });
  });

  it("the right code binds the card for good, verifies the email and starts a full session; reuse is refused", async () => {
    const user = await makeUserAccount("approved");
    secrets.push(user.approvalCode!);
    const client = new Client();
    await signIn(client, user.email, user.password);
    const started = Date.now();
    const res = await client.post("/api/auth/verify-approval", { code: ` ${user.approvalCode!.slice(0, 3)}-${user.approvalCode!.slice(3)} ` });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, email: user.email });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(true);
    expect(client.cookies.has(PENDING_COOKIE)).toBe(false);

    const [card] = await withSystem((tx) => tx.select().from(qrCodes).where(eq(qrCodes.id, user.cardId)));
    expect(card).toMatchObject({ status: "active", accountId: user.id });
    const [row] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, user.id)));
    expect(row!.emailVerified).toBe(true);
    expect(row!.activatedAt).toBeInstanceOf(Date);
    const [claim] = await withSystem((tx) => tx.select().from(claims).where(eq(claims.userId, user.id)));
    expect(claim!.status).toBe("activated");
    const audits = await withSystem((tx) =>
      tx.select().from(auditLog).where(and(eq(auditLog.action, "card.activate"), eq(auditLog.target, `qr:${user.publicId}`))),
    );
    expect(audits).toHaveLength(1);
    await waitForMail(user.email, "welcome", { after: started });

    const session = await client.get<{ user: { email: string } }>("/api/auth/get-session");
    expect(session.body.user.email).toBe(user.email);

    // The same code again (the pending session is gone, and the code is spent).
    const again = await client.post("/api/auth/verify-approval", { code: user.approvalCode });
    expect(again.status).toBe(401);
    // Signing in now goes straight to a full session.
    const later = await signIn(new Client(), user.email, user.password);
    expect(later.body).toEqual({ ok: true, email: user.email });
  });

  it("resend: a new code replaces the old one, at most once a minute", async () => {
    const user = await makeUserAccount("approved");
    secrets.push(user.approvalCode!);
    const client = new Client();
    await signIn(client, user.email, user.password);
    const started = Date.now();
    const first = await client.post("/api/auth/resend-approval", {});
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true, waitFor: 60 });
    const mail = await waitForMail(user.email, "approval_code", { after: started });
    const code = /enter this code: (\d{6})/.exec(mail.text)![1]!;
    secrets.push(code);

    const soon = await client.post("/api/auth/resend-approval", {});
    expect(soon.status).toBe(429);
    expect(soon.body).toMatchObject({ error: "Please wait a moment before asking again." });
    expect((soon.body as { waitFor: number }).waitFor).toBeGreaterThan(0);

    if (code !== user.approvalCode) {
      const old = await client.post("/api/auth/verify-approval", { code: user.approvalCode });
      expect(old.status).toBe(400);
    }
    const ok = await client.post("/api/auth/verify-approval", { code });
    expect(ok.status).toBe(200);
  });

  it("resend needs the pending session", async () => {
    const res = await new Client().post("/api/auth/resend-approval", {});
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Please sign in again.", waitFor: 0 });
  });
});

describe("auth: no account enumeration, lockout, Turnstile", () => {
  it("unknown email and wrong password get the same answer in about the same time", async () => {
    const runs = 10;
    const accounts = await Promise.all(Array.from({ length: runs }, () => makeUserAccount("active")));
    const unknownTimes: number[] = [];
    const wrongTimes: number[] = [];
    // Warm-up so the first request doesn't pay for cold paths.
    await signIn(new Client(), uniqueEmail("warm"), PASSWORD);
    for (let i = 0; i < runs; i++) {
      const unknown = await signIn(new Client(), uniqueEmail("nobody"), PASSWORD);
      const wrong = await signIn(new Client(), accounts[i]!.email, "not the right password at all");
      expect(unknown.status).toBe(401);
      expect(wrong.status).toBe(401);
      expect(unknown.body).toEqual(GENERIC);
      expect(wrong.body).toEqual(GENERIC);
      expect([...unknown.headers.keys()].sort()).toEqual([...wrong.headers.keys()].sort());
      unknownTimes.push(unknown.ms);
      wrongTimes.push(wrong.ms);
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const diff = Math.abs(median(unknownTimes) - median(wrongTimes));
    console.log(`[timing] median unknown ${median(unknownTimes).toFixed(1)} ms, wrong password ${median(wrongTimes).toFixed(1)} ms, diff ${diff.toFixed(1)} ms`);
    expect(diff).toBeLessThan(150);
  });

  it("Turnstile is required after 3 failures; a failing token is refused", async () => {
    const user = await makeUserAccount("active");
    const client = new Client();
    for (let i = 0; i < 3; i++) expect((await signIn(client, user.email, "wrong password number one")).status).toBe(401);
    const noToken = await signIn(client, user.email, user.password);
    expect(noToken.status).toBe(400);
    expect(noToken.body).toMatchObject({ code: "turnstile_required" });
    const badToken = await signIn(client, user.email, user.password, { turnstileToken: "fail-x" });
    expect(badToken.status).toBe(400);
    const ok = await signIn(client, user.email, user.password, { turnstileToken: "ok" });
    expect(ok.body).toEqual({ ok: true, email: user.email });
  });

  it("the 6th wrong password in 15 minutes is locked out and the account is emailed", async () => {
    const user = await makeUserAccount("active");
    const client = new Client();
    const started = Date.now();
    for (let i = 1; i <= 5; i++) {
      const res = await signIn(client, user.email, `wrong password attempt ${i}`, { turnstileToken: "ok" });
      expect(res.status, `attempt ${i}`).toBe(401);
    }
    const sixth = await signIn(client, user.email, "wrong password attempt 6", { turnstileToken: "ok" });
    expect(sixth.status).toBe(429);
    expect(sixth.body).toMatchObject({ error: expect.stringContaining("Sign-in is paused") });
    expect(Number(sixth.headers.get("retry-after"))).toBeGreaterThan(800);
    // Even the right password, from another network, waits.
    const right = await signIn(new Client(), user.email, user.password, { turnstileToken: "ok" });
    expect(right.status).toBe(429);
    await waitForMail(user.email, "account_locked", { after: started });

    // An unknown email locks the same way (no difference between existing and unknown).
    const nobody = uniqueEmail("nobody");
    for (let i = 1; i <= 5; i++) await signIn(new Client(), nobody, `wrong password attempt ${i}`, { turnstileToken: "ok" });
    const nobodySixth = await signIn(new Client(), nobody, "wrong password attempt 6", { turnstileToken: "ok" });
    expect(nobodySixth.status).toBe(429);
    expect(nobodySixth.body).toMatchObject({ error: (sixth.body as { error: string }).error });
  });

  it("a suspended account loses its sessions at once", async () => {
    const user = await makeUserAccount("active");
    const client = new Client();
    await signIn(client, user.email, user.password);
    expect((await client.get("/api/auth/get-session")).body).not.toBeNull();
    await withSystem((tx) => tx.update(users).set({ status: "suspended" }).where(eq(users.id, user.id)));
    expect((await client.get("/api/auth/get-session")).body).toBeNull();
    const left = await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.userId, user.id)));
    expect(left).toHaveLength(0);
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks([...secrets, PASSWORD]);
  });
});
