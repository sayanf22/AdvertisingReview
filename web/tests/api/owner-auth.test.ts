import { spawnSync } from "node:child_process";
import path from "node:path";
import { base32 } from "@better-auth/utils/base32";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { sessions, twoFactors, users } from "@/server/db/schema";
import { LIMITS } from "@/server/limits";
import { makeOwnerAccount, makeUserAccount, PASSWORD, totpCode, uniqueEmail } from "../support/fixtures";
import { Client, freshIp, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { waitForMail } from "../support/mailbox";
import { WEB_DIR } from "../support/pg-admin";

afterAll(async () => {
  await stopBoss();
});

const TURNSTILE = { "x-turnstile-token": "ok" };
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

/** The TOTP secret from the printed otpauth:// link (base32 of the secret's bytes). */
function secretFromUri(output: string): string {
  const uri = /otpauth: (otpauth:\/\/\S+)/.exec(output)![1]!;
  const encoded = new URL(uri).searchParams.get("secret")!;
  return new TextDecoder().decode(base32.decode(encoded));
}

async function ownerSignIn(email: string, password: string, secret: string, client = new Client()) {
  const first = await client.post("/api/auth/sign-in/email", { email, password }, { headers: TURNSTILE });
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ twoFactorRedirect: true });
  const code = await totpCode(secret);
  const second = await client.post("/api/auth/two-factor/verify-totp", { code });
  return { client, code, second };
}

describe("owner-auth: CLI bootstrap, TOTP sign-in, step-up", () => {
  const email = uniqueEmail("cli-owner");
  const password = "granite harbor violin sunrise 2026";
  let secret = "";
  let backupCodes: string[] = [];

  it("owner:create makes an owner with two-factor and prints the link and backup codes once", async () => {
    const result = runOwnerCreate(email, password);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`Owner created: ${email}`);
    expect(result.stdout.match(/^backup: [A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/gm)).toHaveLength(10);
    backupCodes = [...result.stdout.matchAll(/^backup: (\S+)$/gm)].map((m) => m[1]!);
    secret = secretFromUri(result.stdout);
    secrets.push(password, secret);
    const [row] = await withSystem((tx) => tx.select().from(users).where(eq(users.email, email)));
    expect(row).toMatchObject({ role: "owner", status: "approved", emailVerified: true, twoFactorEnabled: true });
    const [tf] = await withSystem((tx) => tx.select().from(twoFactors).where(eq(twoFactors.userId, row!.id)));
    expect(tf!.secret).not.toContain(secret);
    expect(tf!.backupCodes).not.toMatch(/[A-Za-z0-9]{5}-[A-Za-z0-9]{5}/);
  });

  it("a backup code signs in once, in place of the authenticator code", async () => {
    const signIn = async (code: string) => {
      const client = new Client();
      await client.post("/api/auth/sign-in/email", { email, password }, { headers: TURNSTILE });
      const res = await client.post("/api/auth/two-factor/verify-backup-code", { code });
      return { res, client };
    };
    const first = await signIn(backupCodes[0]!);
    expect(first.res.status).toBe(200);
    expect(first.client.cookies.has(SESSION_COOKIE)).toBe(true);
    const again = await signIn(backupCodes[0]!);
    expect(again.res.status).not.toBe(200);
    expect(again.client.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("owner:create refuses an existing email and a weak password", async () => {
    const again = runOwnerCreate(email, password);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("already exists");
    const weak = runOwnerCreate(uniqueEmail("weak-owner"), "short password");
    expect(weak.status).toBe(1);
    expect(weak.stderr).toContain("at least 15 characters");
  });

  it("signs in with password + TOTP; the session lasts 7 days; the device is announced", async () => {
    const started = Date.now();
    const { client, code, second } = await ownerSignIn(email, password, secret);
    expect(second.status).toBe(200);
    expect(client.cookies.has(SESSION_COOKIE)).toBe(true);
    const me = await client.get<{ user: { email: string; role: string }; session: { id: string } }>("/api/auth/get-session");
    expect(me.body.user).toMatchObject({ email, role: "owner" });
    const [row] = await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.id, me.body.session.id)));
    const hours = (row!.expiresAt.getTime() - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(167.9);
    expect(hours).toBeLessThanOrEqual(168);
    await waitForMail(email, "owner_new_device", { after: started });

    // The TOTP step used to sign in can't be used again for step-up.
    const replay = await client.post("/api/owner/step-up", { code });
    expect(replay.status).toBe(400);
    // The next step's code works once.
    const next = await totpCode(secret, 1);
    const ok = await client.post("/api/owner/step-up", { code: next });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, validFor: 600 });
    expect((await client.post("/api/owner/step-up", { code: next })).status).toBe(400);
  });

  it("a TOTP code can't be replayed for a second sign-in", async () => {
    // A fresh owner: the CLI owner's last accepted step is already ahead of "now" after the step-up test.
    const owner = await makeOwnerAccount();
    const a = await ownerSignIn(owner.email, owner.password, owner.totpSecret);
    expect(a.second.status).toBe(200);
    const b = new Client();
    await b.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: TURNSTILE });
    const replay = await b.post("/api/auth/two-factor/verify-totp", { code: a.code });
    expect(replay.status).toBe(401);
    expect(b.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("'trust this device' is refused", async () => {
    const owner = await makeOwnerAccount();
    const client = new Client();
    await client.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: TURNSTILE });
    const res = await client.post("/api/auth/two-factor/verify-totp", { code: await totpCode(owner.totpSecret), trustDevice: true });
    expect(res.status).toBe(400);
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("an owner session idle for more than 7 days is rejected and deleted", async () => {
    const owner = await makeOwnerAccount();
    const { client, second } = await ownerSignIn(owner.email, owner.password, owner.totpSecret);
    expect(second.status).toBe(200);
    const me = await client.get<{ session: { id: string } }>("/api/auth/get-session");
    const id = me.body.session.id;
    await withSystem((tx) => tx.update(sessions).set({ lastSeenAt: sql`now() - interval '8 days'` }).where(eq(sessions.id, id)));
    const res = await client.post("/api/owner/step-up", { code: await totpCode(owner.totpSecret, 1) });
    expect(res.status).toBe(404);
    expect(await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.id, id)))).toHaveLength(0);
  });

  it("step-up answers 404 without an owner session", async () => {
    expect((await new Client().post("/api/owner/step-up", { code: "123456" })).status).toBe(404);
    const user = await makeUserAccount("active");
    const client = new Client();
    await client.post("/api/auth/sign-in/account", { email: user.email, password: user.password });
    expect((await client.post("/api/owner/step-up", { code: "123456" })).status).toBe(404);
  });

  it("an unknown email, a user account and a wrong owner password all look the same on /sign-in/email", async () => {
    const owner = await makeOwnerAccount();
    const user = await makeUserAccount("active");
    const answers = await Promise.all([
      new Client().post("/api/auth/sign-in/email", { email: uniqueEmail(), password: PASSWORD }, { headers: TURNSTILE }),
      new Client().post("/api/auth/sign-in/email", { email: user.email, password: user.password }, { headers: TURNSTILE }),
      new Client().post("/api/auth/sign-in/email", { email: owner.email, password: "not the owner password" }, { headers: TURNSTILE }),
    ]);
    for (const a of answers) {
      expect(a.status).toBe(401);
      expect(a.body).toEqual({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
    }
  });

  it("5 failed owner logins from one network → 429", async () => {
    const owner = await makeOwnerAccount();
    const client = new Client();
    for (let i = 0; i < 5; i++) {
      expect((await client.post("/api/auth/sign-in/email", { email: owner.email, password: `wrong owner password ${i}` }, { headers: TURNSTILE })).status).toBe(401);
    }
    const blocked = await client.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: TURNSTILE });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("10 wrong second-factor codes in an hour, from any network, lock sign-in TOTP and step-up and email the owner", async () => {
    const owner = await makeOwnerAccount();
    const started = Date.now();
    const { client, second } = await ownerSignIn(owner.email, owner.password, owner.totpSecret);
    expect(second.status).toBe(200);
    const live = new Set(await Promise.all([-1, 0, 1, 2].map((offset) => totpCode(owner.totpSecret, offset))));
    let wrong = 100000;
    while (live.has(String(wrong))) wrong++;
    const code = String(wrong);

    // 5 wrong step-up codes and 5 wrong sign-in codes, each from another network: no per-IP limit trips.
    for (let i = 0; i < 5; i++) expect((await client.post("/api/owner/step-up", { code }, { ip: freshIp() })).status).toBe(400);
    const round = new Client();
    expect((await round.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: TURNSTILE })).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await round.post("/api/auth/two-factor/verify-totp", { code }, { ip: freshIp() })).status).toBe(401);
    const mail = await waitForMail(owner.email, "account_locked", { after: started });
    expect(mail.text).toContain("wrong authenticator codes");

    // Now the right code is refused too, at step-up and at sign-in, for an hour.
    const stepUp = await client.post("/api/owner/step-up", { code: await totpCode(owner.totpSecret, 1) }, { ip: freshIp() });
    expect(stepUp.status).toBe(429);
    expect(stepUp.body).toMatchObject({ error: "Too many wrong codes. This account is locked for a while." });
    expect(Number(stepUp.headers.get("retry-after"))).toBeGreaterThan(3000);
    const again = new Client();
    expect((await again.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: TURNSTILE })).status).toBe(200);
    const signIn = await again.post("/api/auth/two-factor/verify-totp", { code: await totpCode(owner.totpSecret, 1) }, { ip: freshIp() });
    expect(signIn.status).toBe(429);
    expect(signIn.body).toMatchObject({ message: "Too many wrong codes. This account is locked for a while." });
    expect(again.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("10 parallel wrong step-up codes from one network: at most 5 are checked, the rest 429", async () => {
    const owner = await makeOwnerAccount();
    const { client, second } = await ownerSignIn(owner.email, owner.password, owner.totpSecret);
    expect(second.status).toBe(200);
    const live = new Set(await Promise.all([-1, 0, 1, 2].map((offset) => totpCode(owner.totpSecret, offset))));
    let wrong = 200000;
    while (live.has(String(wrong))) wrong++;
    const ip = freshIp();
    const answers = await Promise.all(Array.from({ length: 10 }, () => client.post("/api/owner/step-up", { code: String(wrong) }, { ip })));
    const statuses = answers.map((a) => a.status);
    expect(statuses.filter((s) => s === 400).length, statuses.join(",")).toBeLessThanOrEqual(LIMITS.ownerLogin.twoFactorPerIp.points);
    expect(statuses.every((s) => s === 400 || s === 429), statuses.join(",")).toBe(true);
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks([...secrets, email]);
  });
});
