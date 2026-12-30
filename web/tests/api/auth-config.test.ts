import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { signedInOwner } from "../support/cards";
import { makeOwnerAccount, makeUserAccount, PASSWORD, uniqueEmail } from "../support/fixtures";
import { Client, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";

afterAll(async () => {
  await stopBoss();
});

const TURNSTILE = { "x-turnstile-token": "ok" };
const INVALID = { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" };

describe("auth-config: Better Auth is locked down", () => {
  const secrets: string[] = [];

  it("there is no sign-up endpoint", async () => {
    const res = await new Client().post("/api/auth/sign-up/email", { email: uniqueEmail(), password: PASSWORD, name: "X" });
    expect(res.status).toBe(404);
  });

  it("disabled account endpoints answer 404", async () => {
    for (const path of [
      "/api/auth/update-user",
      "/api/auth/change-email",
      "/api/auth/delete-user",
      "/api/auth/two-factor/disable",
      "/api/auth/two-factor/get-totp-uri",
      "/api/auth/two-factor/generate-backup-codes",
      "/api/auth/verify-password",
      "/api/auth/revoke-session",
      "/api/auth/revoke-other-sessions",
      "/api/auth/unlink-account",
      "/api/auth/get-access-token",
      "/api/auth/refresh-token",
      "/api/auth/passkey/update-passkey",
    ]) {
      expect((await new Client().post(path, {})).status, path).toBe(404);
    }
    for (const path of ["/api/auth/list-sessions", "/api/auth/list-accounts", "/api/auth/account-info"]) {
      expect((await new Client().get(path)).status, path).toBe(404);
    }
  });

  it("an owner can't mint new backup codes over HTTP; the printed ones keep working", async () => {
    const { client, owner } = await signedInOwner();
    secrets.push(owner.email, owner.password, owner.totpSecret, ...owner.backupCodes);
    const res = await client.post("/api/auth/two-factor/generate-backup-codes", { password: owner.password });
    expect(res.status).toBe(404);

    const fresh = new Client();
    const first = await fresh.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: TURNSTILE });
    expect(first.status).toBe(200);
    const second = await fresh.post("/api/auth/two-factor/verify-backup-code", { code: owner.backupCodes[0] });
    expect(second.status).toBe(200);
    expect(fresh.cookies.has(SESSION_COOKIE)).toBe(true);
  });

  it("a user account can't get a session through /sign-in/email (generic error, same as unknown)", async () => {
    const user = await makeUserAccount("active");
    secrets.push(user.email, user.password);
    const client = new Client();
    const res = await client.post("/api/auth/sign-in/email", { email: user.email, password: user.password }, { headers: TURNSTILE });
    const unknown = await new Client().post("/api/auth/sign-in/email", { email: uniqueEmail(), password: PASSWORD }, { headers: TURNSTILE });
    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(INVALID);
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
    expect((await client.get("/api/auth/get-session")).body).toBeNull();
  });

  it("an owner can't get a session with the password alone", async () => {
    const owner = await makeOwnerAccount();
    secrets.push(owner.email, owner.password, owner.totpSecret);
    const client = new Client();
    const res = await client.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: TURNSTILE });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(client.cookies.has("dtt.two_factor")).toBe(true);
    expect((await client.get("/api/auth/get-session")).body).toBeNull();
  });

  it("owner sign-in needs Turnstile", async () => {
    const owner = await makeOwnerAccount();
    secrets.push(owner.email);
    const res = await new Client().post("/api/auth/sign-in/email", { email: owner.email, password: owner.password });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "turnstile_required" });
  });

  it("session cookies are HttpOnly and SameSite=Strict", async () => {
    const user = await makeUserAccount("active");
    secrets.push(user.email);
    const client = new Client();
    const res = await client.post("/api/auth/sign-in/account", { email: user.email, password: user.password });
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\//);
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks(secrets);
  });
});
