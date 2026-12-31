import { and, eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { auditLog, verifications } from "@/server/db/schema";
import { makeOwnerAccount, makeUserAccount, uniqueEmail, type FixtureOwner } from "../support/fixtures";
import { Client, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { expectNoMail, mailFor, waitForMail } from "../support/mailbox";

/**
 * Console "Forgot password?" (superadmin and admin): the same endpoint, answer and limits as customers,
 * a link to the console's reset page, and a reset that changes the password, ends every session of the
 * account, and sends an alert email and an audit entry. Sign-in afterwards is email + the new password.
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

/** Console sign-in with email + password (Turnstile header). */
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
  it("signs out every console session, works once, never signs in, and sign-in afterwards is email + new password", async () => {
    const owner = await makeOwnerAccount();
    secrets.push(owner.password);
    // Two signed-in consoles from before the reset.
    const { client: consoleClient, res: first } = await passwordStep(owner, owner.password);
    expect(first.status).toBe(200);
    expect(consoleClient.cookies.has(SESSION_COOKIE)).toBe(true);
    const other = await passwordStep(owner, owner.password);
    expect(other.res.status).toBe(200);
    const token = await ownerLink(owner);
    expect(await tokenValid(token)).toEqual({ valid: true });
    const resetter = new Client();
    const started = Date.now();
    const ok = await reset(token, NEW_PASSWORD, resetter);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ status: true });
    expect(resetter.cookies.has(SESSION_COOKIE)).toBe(false);
    expect((await resetter.get("/api/auth/get-session")).body).toBeNull();
    // Every session from before is gone.
    for (const c of [consoleClient, other.client]) {
      expect((await c.get("/api/auth/get-session")).body).toBeNull();
      expect((await c.get("/api/owner/me")).status).toBe(404);
    }
    // Single use.
    expect((await reset(token, "another owner password 2027")).status).toBe(400);
    expect(await tokenValid(token)).toEqual({ valid: false });
    // The old password is refused; email + the new password signs in.
    expect((await passwordStep(owner, owner.password)).res.status).toBe(401);
    const fresh = await passwordStep(owner, NEW_PASSWORD);
    expect(fresh.res.status).toBe(200);
    expect(fresh.res.body).not.toHaveProperty("twoFactorRedirect");
    expect(fresh.client.cookies.has(SESSION_COOKIE)).toBe(true);
    expect((await fresh.client.get<{ user: { role: string } }>("/api/auth/get-session")).body.user.role).toBe("owner");
    expect((await fresh.client.get("/api/owner/me")).status).toBe(200);
    // The owner is told when, from which device and network (never the full address); the reset is audited.
    const alert = await waitForMail(owner.email, "owner_password_changed", { after: started });
    const hint = `${resetter.ip.split(".").slice(0, 2).join(".")}…`;
    expect(alert.text).toContain(`Network: ${hint}`);
    expect(alert.text).not.toContain(resetter.ip);
    expect(alert.text).toContain("Sign in with your email and new password.");
    expect(alert.text).not.toContain("authenticator");
    expect(mailFor(owner.email, "password_changed")).toHaveLength(0);
    const audits = await withSystem((tx) =>
      tx.select().from(auditLog).where(and(eq(auditLog.actorId, owner.id), eq(auditLog.action, "owner.password_reset"))),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.target).toBe(`user:${owner.id}`);
  });
  it("an admin's reset works the same way: console reset page, every session ends, email + new password", async () => {
    const admin = await makeOwnerAccount({ role: "admin" });
    secrets.push(admin.password);
    const before = await passwordStep(admin, admin.password);
    expect(before.res.status).toBe(200);
    const token = await ownerLink(admin);
    const started = Date.now();
    expect((await reset(token, NEW_PASSWORD)).status).toBe(200);
    expect((await before.client.get("/api/owner/me")).status).toBe(404);
    const fresh = await passwordStep(admin, NEW_PASSWORD);
    expect(fresh.res.status).toBe(200);
    expect((await fresh.client.get<{ user: { role: string } }>("/api/auth/get-session")).body.user.role).toBe("staff");
    await waitForMail(admin.email, "owner_password_changed", { after: started });
  });  it("a reset spends the owner's other links too", async () => {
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
    expect((await passwordStep(owner, owner.password)).res.status).toBe(200);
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
