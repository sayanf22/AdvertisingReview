import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { verifications } from "@/server/db/schema";
import { makeUserAccount, uniqueEmail, type FixtureUser } from "../support/fixtures";
import { Client, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { expectNoMail, mailFor, waitForMail } from "../support/mailbox";
import { BREACHED_PASSWORDS, HIBP_DOWN_PASSWORD } from "../support/stub-server";

afterAll(async () => {
  await stopBoss();
});

const TURNSTILE = { "x-turnstile-token": "ok" };
const secrets: string[] = [];
const NEW_PASSWORD = "copper meadow falcon riddle 77";

const forgot = (email: string, client = new Client()) => client.post("/api/auth/request-password-reset", { email }, { headers: TURNSTILE });

async function resetToken(user: FixtureUser): Promise<string> {
  const started = Date.now();
  const res = await forgot(user.email);
  expect(res.status).toBe(200);
  const mail = await waitForMail(user.email, "reset_link", { after: started });
  const url = /(http:\/\/\S+\/reset-password\?token=\S+)/.exec(mail.text)![1]!;
  const token = new URL(url).searchParams.get("token")!;
  secrets.push(token);
  return token;
}

const reset = (token: string, newPassword: string) => new Client().post("/api/auth/reset-password", { token, newPassword });

describe("password: forgot password", () => {
  it("unknown, activated and not-activated emails get the same answer; only the activated one gets a link", async () => {
    const active = await makeUserAccount("active");
    const approved = await makeUserAccount("approved");
    const pending = await makeUserAccount("pending");
    const unknown = uniqueEmail("nobody");
    secrets.push(active.email, approved.email, pending.email, unknown);
    const started = Date.now();
    const answers = await Promise.all([forgot(unknown), forgot(active.email), forgot(approved.email), forgot(pending.email)]);
    for (const a of answers) {
      expect(a.status).toBe(200);
      expect(a.body).toEqual(answers[0]!.body);
    }
    const mail = await waitForMail(active.email, "reset_link", { after: started });
    expect(mail.text).toMatch(/http:\/\/localhost:3100\/reset-password\?token=/);
    secrets.push(new URL(/(http:\/\/\S+)/.exec(mail.text)![1]!).searchParams.get("token")!);
    await expectNoMail(approved.email, "reset_link", 3_000, started);
    expect(mailFor(pending.email, "reset_link")).toHaveLength(0);
    expect(mailFor(unknown, "reset_link")).toHaveLength(0);
  });

  it("over 3 requests per email per hour: same answer, nothing more is sent", async () => {
    const user = await makeUserAccount("active");
    const started = Date.now();
    for (let i = 0; i < 4; i++) expect((await forgot(user.email)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 4_000));
    expect(mailFor(user.email, "reset_link").filter((m) => Date.parse(m.at) >= started)).toHaveLength(3);
  });
});

describe("password: reset link", () => {
  it("rejects 14-character, breached and email-based passwords, keeps the link usable, then resets and revokes sessions", async () => {
    const user = await makeUserAccount("active");
    const old = new Client();
    await old.post("/api/auth/sign-in/account", { email: user.email, password: user.password });
    expect(old.cookies.has(SESSION_COOKIE)).toBe(true);

    const token = await resetToken(user);
    expect((await new Client().post("/api/auth/reset-token-valid", { token })).body).toEqual({ valid: true });

    const short = await reset(token, "fourteen chars");
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ code: "PASSWORD_REJECTED", message: expect.stringContaining("at least 15") });
    const breached = await reset(token, BREACHED_PASSWORDS[0]!);
    expect(breached.status).toBe(400);
    expect(breached.body).toMatchObject({ message: expect.stringContaining("data breach") });
    const local = user.email.split("@")[0]!;
    const fromEmail = await reset(token, `${local} ${local}`);
    expect(fromEmail.status).toBe(400);
    const hibpDown = await reset(token, HIBP_DOWN_PASSWORD);
    expect(hibpDown.body).toMatchObject({ message: "We couldn't check this password right now. Try again in a minute." });
    // Still valid after the rejected tries (4 of 5).
    expect((await new Client().post("/api/auth/reset-token-valid", { token })).body).toEqual({ valid: true });

    const started = Date.now();
    const ok = await reset(token, NEW_PASSWORD);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ status: true });
    await waitForMail(user.email, "password_changed", { after: started });

    // The old session is gone on its next request.
    const after = await old.post("/api/auth/change-password", { currentPassword: user.password, newPassword: "another fine password 99" });
    expect(after.status).toBe(401);
    expect((await old.get("/api/auth/get-session")).body).toBeNull();
    // The link is single use.
    const reuse = await reset(token, "yet another password here 1");
    expect(reuse.status).toBe(400);
    expect((await new Client().post("/api/auth/reset-token-valid", { token })).body).toEqual({ valid: false });
    // The new password works, the old one doesn't.
    expect((await new Client().post("/api/auth/sign-in/account", { email: user.email, password: NEW_PASSWORD })).body).toEqual({ ok: true, email: user.email });
    expect((await new Client().post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(401);
  });

  it("a link older than 1 hour is refused", async () => {
    const user = await makeUserAccount("active");
    const token = await resetToken(user);
    await withSystem((tx) => tx.update(verifications).set({ expiresAt: sql`now() - interval '1 minute'` }).where(eq(verifications.value, user.id)));
    const res = await reset(token, NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect((await new Client().post("/api/auth/reset-token-valid", { token })).body).toEqual({ valid: false });
  });

  it("5 rejected passwords kill the link", async () => {
    const user = await makeUserAccount("active");
    const token = await resetToken(user);
    for (let i = 0; i < 5; i++) expect((await reset(token, "too short")).status).toBe(400);
    const res = await reset(token, NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "INVALID_TOKEN" });
  });

  it("reset tokens are stored hashed", async () => {
    const user = await makeUserAccount("active");
    const token = await resetToken(user);
    const rows = await withSystem((tx) => tx.select().from(verifications).where(eq(verifications.value, user.id)));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.identifier).not.toContain(token);
  });
});

describe("password: change password", () => {
  it("needs the current password, applies the rules, and signs out the other devices", async () => {
    const user = await makeUserAccount("active");
    const here = new Client();
    const other = new Client();
    await here.post("/api/auth/sign-in/account", { email: user.email, password: user.password });
    await other.post("/api/auth/sign-in/account", { email: user.email, password: user.password });

    const change = (currentPassword: string, newPassword: string) => here.post("/api/auth/change-password", { currentPassword, newPassword });
    expect((await change(user.password, "fourteen chars")).status).toBe(400);
    expect((await change(user.password, BREACHED_PASSWORDS[1]!)).body).toMatchObject({ message: expect.stringContaining("data breach") });
    const local = user.email.split("@")[0]!;
    expect((await change(user.password, `${local}${local}`)).status).toBe(400);
    expect((await change(user.password, user.password)).body).toMatchObject({ message: "Choose a password you haven't used here." });
    const wrongCurrent = await change("not my current password", NEW_PASSWORD);
    expect(wrongCurrent.status).toBe(400);
    expect(wrongCurrent.body).toMatchObject({ code: "INVALID_PASSWORD" });

    const started = Date.now();
    const ok = await change(user.password, NEW_PASSWORD);
    expect(ok.status).toBe(200);
    // This device stays signed in (new session); the other one is signed out.
    expect((await here.get<{ user: { email: string } }>("/api/auth/get-session")).body.user.email).toBe(user.email);
    expect((await other.get("/api/auth/get-session")).body).toBeNull();
    await waitForMail(user.email, "password_changed", { after: started });
  });

  it("5 wrong current passwords in 15 minutes pause change password for that account only", async () => {
    const user = await makeUserAccount("active");
    const client = new Client();
    expect((await client.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);
    const change = (currentPassword: string) => client.post("/api/auth/change-password", { currentPassword, newPassword: NEW_PASSWORD });
    for (let i = 0; i < 5; i++) expect((await change(`not my current password ${i}`)).status, `try ${i + 1}`).toBe(400);
    const paused = await change(user.password);
    expect(paused.status).toBe(429);
    expect(Number(paused.headers.get("retry-after"))).toBeGreaterThan(0);

    const other = await makeUserAccount("active");
    const otherClient = new Client();
    expect((await otherClient.post("/api/auth/sign-in/account", { email: other.email, password: other.password })).status).toBe(200);
    expect((await otherClient.post("/api/auth/change-password", { currentPassword: other.password, newPassword: NEW_PASSWORD })).status).toBe(200);
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks([...secrets, NEW_PASSWORD, ...BREACHED_PASSWORDS]);
  });
});
