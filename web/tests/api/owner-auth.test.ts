import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { auditLog, sessions, users } from "@/server/db/schema";
import { LIMITS } from "@/server/limits";
import { makeOwnerAccount, makeUserAccount, PASSWORD, uniqueEmail, type FixtureOwner } from "../support/fixtures";
import { Client, freshIp, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { mailFor, waitForMail } from "../support/mailbox";
import { WEB_DIR } from "../support/pg-admin";
import { BREACHED_PASSWORDS } from "../support/stub-server";

/**
 * Console sign-in (console accounts D2-D4, D8): email + password for superadmins (role owner) and
 * admins (role staff), the 7-day session, the limits and lockouts, password step-up, and password
 * change. No authenticator anywhere.
 */

afterAll(async () => {
  await stopBoss();
});

const TURNSTILE = { "x-turnstile-token": "ok" };
const INVALID = { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" };
const secrets: string[] = [];

function runOwnerCreate(email: string, password: string) {
  const stack = inject("stack");
  return spawnSync(process.execPath, ["--import", "tsx", path.join("scripts", "owner-create.ts"), "--email", email, "--name", "Platform Owner", "--non-interactive"], {
    cwd: WEB_DIR,
    env: { ...process.env, ...stack.env, OWNER_PASSWORD: password },
    encoding: "utf8",
    windowsHide: true,
  });
}

/** POST /api/auth/sign-in/email with Turnstile, from a fresh network unless a client is given. */
async function consoleSignIn(email: string, password: string, client = new Client()) {
  const res = await client.post<Record<string, unknown>>("/api/auth/sign-in/email", { email, password }, { headers: TURNSTILE });
  return { client, res };
}

async function signedIn(owner: FixtureOwner) {
  const { client, res } = await consoleSignIn(owner.email, owner.password);
  expect(res.status).toBe(200);
  return client;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

describe("owner-auth: CLI bootstrap", () => {
  const email = uniqueEmail("cli-owner");
  const password = "granite harbor violin sunrise 2026";

  it("owner:create makes a superadmin with email + password only, and prints no authenticator link or backup codes", async () => {
    const result = runOwnerCreate(email, password);
    secrets.push(password);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`Superadmin created: ${email}`);
    expect(result.stdout).toContain("/ar-hq/login with this email and your password.");
    expect(result.stdout).not.toMatch(/otpauth/i);
    expect(result.stdout).not.toMatch(/backup/i);
    expect(result.stdout).not.toContain(password);
    const [row] = await withSystem((tx) => tx.select().from(users).where(eq(users.email, email)));
    expect(row).toMatchObject({ role: "owner", status: "approved", emailVerified: true, twoFactorEnabled: false });
    const [entry] = await withSystem((tx) => tx.select().from(auditLog).where(and(eq(auditLog.actorId, row!.id), eq(auditLog.action, "owner.create"))));
    expect(entry!.meta).toEqual({ via: "cli", role: "superadmin" });

    const { client, res } = await consoleSignIn(email, password);
    expect(res.status).toBe(200);
    expect((await client.get<{ user: { role: string } }>("/api/auth/get-session")).body.user.role).toBe("owner");
  });

  it("owner:create refuses an existing email and a weak password", async () => {
    const again = runOwnerCreate(email, password);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("already exists");
    const weak = runOwnerCreate(uniqueEmail("weak-owner"), "short password");
    expect(weak.status).toBe(1);
    expect(weak.stderr).toContain("at least 15 characters");
  });
});

describe("owner-auth: sign-in with email + password", () => {
  it("a superadmin signs in with email + password; the session lasts 7 days; the device is announced", async () => {
    const owner = await makeOwnerAccount();
    secrets.push(owner.password);
    const started = Date.now();
    const { client, res } = await consoleSignIn(owner.email, owner.password);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("twoFactorRedirect");
    expect(client.cookies.has(SESSION_COOKIE)).toBe(true);
    const me = await client.get<{ user: { email: string; role: string }; session: { id: string } }>("/api/auth/get-session");
    expect(me.body.user).toMatchObject({ email: owner.email, role: "owner" });
    const [row] = await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.id, me.body.session.id)));
    const hours = (row!.expiresAt.getTime() - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(167.9);
    expect(hours).toBeLessThanOrEqual(168);
    await waitForMail(owner.email, "owner_new_device", { after: started });
    const consoleMe = await client.get<{ user: { role: string; consoleRole: string } }>("/api/owner/me");
    expect(consoleMe.status).toBe(200);
    expect(consoleMe.body.user).toMatchObject({ role: "owner", consoleRole: "superadmin" });
  });

  it("an admin signs in the same way, sees the console, and gets 403 on superadmin-only endpoints", async () => {
    const admin = await makeOwnerAccount({ role: "admin" });
    secrets.push(admin.password);
    const started = Date.now();
    const { client, res } = await consoleSignIn(admin.email, admin.password);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("twoFactorRedirect");
    expect((await client.get<{ user: { role: string } }>("/api/auth/get-session")).body.user.role).toBe("staff");
    const me = await client.get<{ user: { consoleRole: string } }>("/api/owner/me");
    expect(me.status).toBe(200);
    expect(me.body.user.consoleRole).toBe("admin");
    expect((await client.get("/api/owner/overview")).status).toBe(200);
    const audit = await client.get("/api/owner/audit");
    expect(audit.status).toBe(403);
    expect(audit.body).toEqual({ code: "superadmin_required", error: "Only a superadmin can do this." });
    await waitForMail(admin.email, "owner_new_device", { after: started });
  });

  it("an account that had the authenticator before (two_factors row, flag on) signs in with email + password", async () => {
    const owner = await makeOwnerAccount({ legacyTotp: true });
    secrets.push(owner.password);
    const { client, res } = await consoleSignIn(owner.email, owner.password);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("twoFactorRedirect");
    expect(client.cookies.has(SESSION_COOKIE)).toBe(true);
    expect(client.cookies.has("dtt.two_factor")).toBe(false);
    expect((await client.get("/api/owner/me")).status).toBe(200);
  });

  it("an unknown email, a shop user and a wrong password get the same 401 answer, with similar timing", async () => {
    const owner = await makeOwnerAccount();
    const user = await makeUserAccount("active");
    secrets.push(owner.password, user.password);
    const unknownMs: number[] = [];
    const userMs: number[] = [];
    const wrongMs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const unknown = await consoleSignIn(uniqueEmail("nobody"), PASSWORD);
      const shop = await consoleSignIn(user.email, user.password);
      const wrong = await consoleSignIn(owner.email, `not the owner password ${i}`);
      for (const a of [unknown, shop, wrong]) {
        expect(a.res.status).toBe(401);
        expect(a.res.body).toEqual(INVALID);
        expect(a.client.cookies.has(SESSION_COOKIE)).toBe(false);
      }
      unknownMs.push(unknown.res.ms);
      userMs.push(shop.res.ms);
      wrongMs.push(wrong.res.ms);
    }
    expect(Math.abs(median(userMs) - median(unknownMs))).toBeLessThan(250);
    expect(Math.abs(median(wrongMs) - median(unknownMs))).toBeLessThan(250);
  });

  it("5 failed sign-ins from one network → 429", async () => {
    const owner = await makeOwnerAccount();
    const client = new Client();
    for (let i = 0; i < 5; i++) {
      expect((await consoleSignIn(owner.email, `wrong owner password ${i}`, client)).res.status).toBe(401);
    }
    const blocked = await consoleSignIn(owner.email, owner.password, client);
    expect(blocked.res.status).toBe(429);
    expect(Number(blocked.res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("10 failed sign-ins in an hour for one account, from any network, lock it for an hour and email it", async () => {
    const owner = await makeOwnerAccount();
    const started = Date.now();
    for (let i = 0; i < LIMITS.ownerLogin.failuresPerAccount.points; i++) {
      expect((await consoleSignIn(owner.email, `wrong owner password ${i}`)).res.status, `attempt ${i + 1}`).toBe(401);
    }
    const locked = await consoleSignIn(owner.email, owner.password);
    expect(locked.res.status).toBe(429);
    expect(locked.res.body).toMatchObject({ message: "Too many failed sign-ins. This account is locked for a while." });
    expect(Number(locked.res.headers.get("retry-after"))).toBeGreaterThan(3000);
    expect(locked.client.cookies.has(SESSION_COOKIE)).toBe(false);
    const mail = await waitForMail(owner.email, "account_locked", { after: started });
    expect(mail.text).toContain("several wrong passwords");
  });

  it("needs the robot check, verified on the server", async () => {
    const owner = await makeOwnerAccount();
    const none = await new Client().post("/api/auth/sign-in/email", { email: owner.email, password: owner.password });
    expect(none.status).toBe(400);
    expect(none.body).toMatchObject({ code: "turnstile_required" });
    const failed = new Client();
    const res = await failed.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: { "x-turnstile-token": "fail-token" } });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "turnstile_required" });
    expect(failed.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("a planted session cookie is replaced by a new server token and never gives a session", async () => {
    const owner = await makeOwnerAccount();
    const planted = randomBytes(24).toString("base64url");
    const client = new Client();
    client.cookies.set(SESSION_COOKIE, planted);
    const { res } = await consoleSignIn(owner.email, owner.password, client);
    expect(res.status).toBe(200);
    const issued = client.cookies.get(SESSION_COOKIE)!;
    expect(issued).toBeTruthy();
    expect(issued).not.toBe(planted);
    expect(issued).not.toContain(planted);
    const attacker = new Client();
    attacker.cookies.set(SESSION_COOKIE, planted);
    expect((await attacker.get("/api/auth/get-session")).body).toBeNull();
    expect((await attacker.get("/api/owner/me")).status).toBe(404);
  });

  it("console session cookies are HttpOnly and SameSite=Strict", async () => {
    const owner = await makeOwnerAccount();
    const { res } = await consoleSignIn(owner.email, owner.password);
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\//);
  });

  it("a console session idle for more than 7 days is rejected and deleted", async () => {
    const owner = await makeOwnerAccount();
    const client = await signedIn(owner);
    const me = await client.get<{ session: { id: string } }>("/api/auth/get-session");
    const id = me.body.session.id;
    await withSystem((tx) => tx.update(sessions).set({ lastSeenAt: sql`now() - interval '8 days'` }).where(eq(sessions.id, id)));
    const res = await client.post("/api/owner/step-up", { password: owner.password });
    expect(res.status).toBe(404);
    expect(await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.id, id)))).toHaveLength(0);
  });
});

describe("owner-auth: password step-up", () => {
  it("answers 404 without a console session and to a shop user", async () => {
    expect((await new Client().post("/api/owner/step-up", { password: PASSWORD })).status).toBe(404);
    const user = await makeUserAccount("active");
    const client = new Client();
    expect((await client.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);
    expect((await client.post("/api/owner/step-up", { password: user.password })).status).toBe(404);
  });

  it("wrong password 400, right 200; a sensitive action is 403 step_up_required before and works after", async () => {
    const owner = await makeOwnerAccount();
    const client = await signedIn(owner);
    const before = await client.post("/api/owner/batches", { name: "Step-up batch", count: 1 });
    expect(before.status).toBe(403);
    expect(before.body).toEqual({ code: "step_up_required", error: "Enter your password to continue." });
    const wrong = await client.post("/api/owner/step-up", { password: "not the right password at all" });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toEqual({ error: "That password isn't right." });
    expect((await client.post("/api/owner/step-up", { password: owner.password, code: "123456" })).status).toBe(400);
    const ok = await client.post("/api/owner/step-up", { password: owner.password });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, validFor: 600 });
    const after = await client.post("/api/owner/batches", { name: "Step-up batch", count: 1 });
    expect(after.status).toBe(202);
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(and(eq(auditLog.actorId, owner.id), eq(auditLog.action, "owner.step_up"))));
    expect(audits).toHaveLength(1);
  });

  it("an admin confirms with their own password too", async () => {
    const admin = await makeOwnerAccount({ role: "admin" });
    const client = await signedIn(admin);
    expect((await client.post("/api/owner/step-up", { password: admin.password })).status).toBe(200);
    expect((await client.get<{ stepUp: { fresh: boolean } }>("/api/owner/me")).body.stepUp.fresh).toBe(true);
  });

  it("10 parallel wrong step-ups from one network: at most 5 are checked, the rest 429", async () => {
    const owner = await makeOwnerAccount();
    const client = await signedIn(owner);
    const ip = freshIp();
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => client.post("/api/owner/step-up", { password: `wrong step-up password ${i}` }, { ip })));
    const statuses = answers.map((a) => a.status);
    expect(statuses.filter((s) => s === 400).length, statuses.join(",")).toBeLessThanOrEqual(LIMITS.ownerLogin.stepUpPerIp.points);
    expect(statuses.every((s) => s === 400 || s === 429), statuses.join(",")).toBe(true);
  });

  it("10 wrong step-up passwords in an hour, from any network, lock step-up for an hour and email the account", async () => {
    const owner = await makeOwnerAccount();
    const client = await signedIn(owner);
    const started = Date.now();
    for (let i = 0; i < LIMITS.ownerLogin.stepUpPerAccount.points; i++) {
      expect((await client.post("/api/owner/step-up", { password: `wrong step-up password ${i}` }, { ip: freshIp() })).status).toBe(400);
    }
    const mail = await waitForMail(owner.email, "account_locked", { after: started });
    expect(mail.text).toContain("several wrong passwords when confirming an action");
    const locked = await client.post("/api/owner/step-up", { password: owner.password }, { ip: freshIp() });
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ error: "Too many wrong passwords. Confirming actions is locked for a while." });
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(3000);
  });
});

describe("owner-auth: password change", () => {
  const change = (client: Client, currentPassword: string, newPassword: string) =>
    client.post<Record<string, unknown>>("/api/auth/change-password", { currentPassword, newPassword });

  it("refuses a wrong current password, a 14-character and a breached password", async () => {
    const owner = await makeOwnerAccount();
    const client = await signedIn(owner);
    expect((await change(client, "not my current password", "brand new console password 1")).status).toBe(400);
    const short = await change(client, owner.password, "fourteen chars");
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ code: "PASSWORD_REJECTED" });
    const breached = await change(client, owner.password, BREACHED_PASSWORDS[1]!);
    expect(breached.status).toBe(400);
    expect(breached.body).toMatchObject({ message: expect.stringContaining("data breach") });
    // The old password still works.
    expect((await consoleSignIn(owner.email, owner.password)).res.status).toBe(200);
  });

  it("a change signs out the other session at once, keeps this one, emails the alert and is audited", async () => {
    const owner = await makeOwnerAccount();
    const next = "lantern copper meadow violin 31";
    secrets.push(owner.password, next);
    const client = await signedIn(owner);
    const other = await signedIn(owner);
    expect((await other.get("/api/owner/me")).status).toBe(200);
    const started = Date.now();
    const res = await change(client, owner.password, next);
    expect(res.status).toBe(200);
    expect((await other.get("/api/auth/get-session")).body).toBeNull();
    expect((await other.get("/api/owner/me")).status).toBe(404);
    expect((await client.get("/api/owner/me")).status).toBe(200);
    expect((await consoleSignIn(owner.email, owner.password)).res.status).toBe(401);
    expect((await consoleSignIn(owner.email, next)).res.status).toBe(200);
    const alert = await waitForMail(owner.email, "owner_password_changed", { after: started });
    expect(alert.text).toContain("Sign in with your email and new password.");
    expect(alert.text).toMatch(/Network: \d+\.\d+…/);
    expect(mailFor(owner.email, "password_changed")).toHaveLength(0);
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(and(eq(auditLog.actorId, owner.id), eq(auditLog.action, "owner.password_change"))));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.target).toBe(`user:${owner.id}`);
  });
});

describe("owner-auth: leaks", () => {
  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks([...secrets, ...BREACHED_PASSWORDS]);
  });
});
