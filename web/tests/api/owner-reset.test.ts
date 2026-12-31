import { and, eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { auditLog, users, verifications } from "@/server/db/schema";
import { makeOwnerAccount, makeUserAccount, totpCode, uniqueEmail, type FixtureOwner } from "../support/fixtures";
import { Client, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { expectNoMail, mailFor, waitForMail } from "../support/mailbox";

/**
 * Owner "Forgot password?" (owner console sign-in): the same endpoint, answer and limits as customers,
 * a link to the console's reset page, and a reset that changes only the password. Two-factor stays on,
 * every owner session and waiting sign-in ends, and the owner gets an alert email and an audit entry.
 */

afterAll(async () => {
  await stopBoss();
});

const TURNSTILE = { "x-turnstile-token": "ok" };
const NEW_PASSWORD = "quartz lagoon pepper willow 64";
const secrets: string[] = [NEW_PASSWORD];

const forgot = (email: string, client = new Client(), headers: Record<string, string> = TURNSTILE) =>
  client.post("/api/auth/request-password-reset", { email }, { headers });
const reset = (token: string, newPassword: string, client = new Client()) => client.post("/api/auth/reset-password", { token, newPassword });
const tokenValid = async (token: string) => (await new Client().post("/api/auth/reset-token-valid", { token })).body;

async function ownerLink(owner: FixtureOwner): Promise<string> {
  const started = Date.now();
  expect((await forgot(owner.email)).status).toBe(200);
  const mail = await waitForMail(owner.email, "reset_link", { after: started });
  const url = /(http:\/\/\S+\/ar-hq\/reset-password\?token=\S+)/.exec(mail.text)?.[1];
  expect(url, mail.text).toBeTruthy();
  const token = new URL(url!).searchParams.get("token")!;
  secrets.push(token);
  return token;
}

/** Password step of the console sign-in: always ends at the second factor, never in a session. */
async function passwordStep(owner: FixtureOwner, password: string, client = new Client()) {
  const res = await client.post("/api/auth/sign-in/email", { email: owner.email, password }, { headers: TURNSTILE });
  return { client, res };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

describe("owner-reset: request a link", () => {
  it("unknown email, user and owner get the same answer; the owner's link opens the console reset page", async () => {
    const owner = await makeOwnerAccount();
    const user = await makeUserAccount("active");
    const unknown = uniqueEmail("nobody");
    secrets.push(owner.password, user.password);
    const started = Date.now();
    const answers = await Promise.all([forgot(unknown), forgot(user.email), forgot(owner.email)]);
    for (const a of answers) {
      expect(a.status).toBe(200);
      expect(a.body).toEqual(answers[0]!.body);
    }
    const ownerMail = await waitForMail(owner.email, "reset_link", { after: started });
    expect(ownerMail.text).toMatch(/http:\/\/localhost:3100\/ar-hq\/reset-password\?token=/);
    const userMail = await waitForMail(user.email, "reset_link", { after: started });
    expect(userMail.text).toMatch(/http:\/\/localhost:3100\/reset-password\?token=/);
    for (const m of [ownerMail, userMail]) secrets.push(new URL(/(http:\/\/\S+)/.exec(m.text)![1]!).searchParams.get("token")!);
    expect(mailFor(unknown)).toHaveLength(0);
  });

  it("answers an owner email about as fast as an unknown one (the email is queued after the answer)", async () => {
    const owner = await makeOwnerAccount();
    const ownerMs: number[] = [];
    const unknownMs: number[] = [];
    for (let i = 0; i < 3; i++) {
      ownerMs.push((await forgot(owner.email)).ms);
      unknownMs.push((await forgot(uniqueEmail("nobody"))).ms);
    }
    expect(Math.abs(median(ownerMs) - median(unknownMs))).toBeLessThan(250);
  });

  it("needs the robot check, verified on the server", async () => {
    const owner = await makeOwnerAccount();
    const started = Date.now();
    const none = await forgot(owner.email, new Client(), {});
    expect(none.status).toBe(400);
    expect(none.body).toMatchObject({ code: "turnstile_required" });
    const failed = await forgot(owner.email, new Client(), { "x-turnstile-token": "fail-token" });
    expect(failed.status).toBe(400);
    expect(failed.body).toMatchObject({ code: "turnstile_required" });
    await expectNoMail(owner.email, "reset_link", 3_000, started);
  });

  it("over 3 links per owner email per hour: same answer, nothing more is sent; 10 per network per hour", async () => {
    const owner = await makeOwnerAccount();
    const started = Date.now();
    for (let i = 0; i < 4; i++) expect((await forgot(owner.email)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 4_000));
    expect(mailFor(owner.email, "reset_link").filter((m) => Date.parse(m.at) >= started)).toHaveLength(3);

    const network = new Client();
    for (let i = 0; i < 10; i++) expect((await forgot(uniqueEmail("nobody"), network)).status, `request ${i + 1}`).toBe(200);
    expect((await forgot(owner.email, network)).status).toBe(429);
  });
});

describe("owner-reset: reset with the link", () => {
  it("signs out every owner session, works once, never signs in, and sign-in still needs the second factor", async () => {
    const owner = await makeOwnerAccount();
    secrets.push(owner.password, owner.totpSecret);

    // A signed-in console and a sign-in waiting for its authenticator code, both from before the reset.
    const { client: consoleClient } = await passwordStep(owner, owner.password);
    expect((await consoleClient.post("/api/auth/two-factor/verify-totp", { code: await totpCode(owner.totpSecret) })).status).toBe(200);
    expect(consoleClient.cookies.has(SESSION_COOKIE)).toBe(true);
    const waiting = await passwordStep(owner, owner.password);
    expect(waiting.res.body).toMatchObject({ twoFactorRedirect: true });

    const token = await ownerLink(owner);
    expect(await tokenValid(token)).toEqual({ valid: true });

    const resetter = new Client();
    const started = Date.now();
    const ok = await reset(token, NEW_PASSWORD, resetter);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ status: true });
    expect(resetter.cookies.has(SESSION_COOKIE)).toBe(false);
    expect((await resetter.get("/api/auth/get-session")).body).toBeNull();

    // Every session from before is gone, and so is the sign-in that was waiting for its code.
    expect((await consoleClient.get("/api/auth/get-session")).body).toBeNull();
    expect((await consoleClient.get("/api/owner/me")).status).toBe(404);
    const late = await waiting.client.post("/api/auth/two-factor/verify-totp", { code: await totpCode(owner.totpSecret, 1) });
    expect(late.status).toBe(401);
    expect(waiting.client.cookies.has(SESSION_COOKIE)).toBe(false);

    // Single use.
    expect((await reset(token, "another owner password 2027")).status).toBe(400);
    expect(await tokenValid(token)).toEqual({ valid: false });

    // Two-factor is still on; the old password is refused; the new one leads to the second factor only.
    const [row] = await withSystem((tx) => tx.select({ twoFactorEnabled: users.twoFactorEnabled }).from(users).where(eq(users.id, owner.id)));
    expect(row!.twoFactorEnabled).toBe(true);
    expect((await passwordStep(owner, owner.password)).res.status).toBe(401);
    const fresh = await passwordStep(owner, NEW_PASSWORD);
    expect(fresh.res.status).toBe(200);
    expect(fresh.res.body).toMatchObject({ twoFactorRedirect: true });
    expect(fresh.client.cookies.has(SESSION_COOKIE)).toBe(false);
    expect((await fresh.client.get("/api/auth/get-session")).body).toBeNull();
    expect((await fresh.client.get("/api/owner/me")).status).toBe(404);
    const second = await fresh.client.post("/api/auth/two-factor/verify-totp", { code: await totpCode(owner.totpSecret, 1) });
    expect(second.status).toBe(200);
    expect((await fresh.client.get<{ user: { role: string } }>("/api/auth/get-session")).body.user.role).toBe("owner");

    // A backup code still works in place of the app code.
    const backup = await passwordStep(owner, NEW_PASSWORD);
    expect((await backup.client.post("/api/auth/two-factor/verify-backup-code", { code: owner.backupCodes[0] })).status).toBe(200);

    // The owner is told when, from which device and network (never the full address); the reset is audited.
    const alert = await waitForMail(owner.email, "owner_password_changed", { after: started });
    const hint = `${resetter.ip.split(".").slice(0, 2).join(".")}…`;
    expect(alert.text).toContain(`Network: ${hint}`);
    expect(alert.text).not.toContain(resetter.ip);
    expect(alert.text).toContain("authenticator code");
    expect(mailFor(owner.email, "password_changed")).toHaveLength(0);
    const audits = await withSystem((tx) =>
      tx.select().from(auditLog).where(and(eq(auditLog.actorId, owner.id), eq(auditLog.action, "owner.password_reset"))),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.target).toBe(`user:${owner.id}`);
  });

  it("a reset spends the owner's other links too", async () => {
    const owner = await makeOwnerAccount();
    const first = await ownerLink(owner);
    const second = await ownerLink(owner);
    expect((await reset(second, NEW_PASSWORD)).status).toBe(200);
    expect(await tokenValid(first)).toEqual({ valid: false });
    expect((await reset(first, "yet another owner password 9")).status).toBe(400);
  });

  it("a link older than 1 hour is refused", async () => {
    const owner = await makeOwnerAccount();
    const token = await ownerLink(owner);
    await withSystem((tx) => tx.update(verifications).set({ expiresAt: sql`now() - interval '1 minute'` }).where(eq(verifications.value, owner.id)));
    const res = await reset(token, NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "INVALID_TOKEN" });
    expect(await tokenValid(token)).toEqual({ valid: false });
    expect((await passwordStep(owner, owner.password)).res.body).toMatchObject({ twoFactorRedirect: true });
  });

  it("applies the password rules to the owner's new password", async () => {
    const owner = await makeOwnerAccount();
    const token = await ownerLink(owner);
    const short = await reset(token, "fourteen chars");
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ code: "PASSWORD_REJECTED" });
    const local = owner.email.split("@")[0]!;
    expect((await reset(token, `${local} ${local}`)).status).toBe(400);
    expect(await tokenValid(token)).toEqual({ valid: true });
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks(secrets);
  });
});
