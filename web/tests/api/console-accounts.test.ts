import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { HIBP_UNAVAILABLE } from "@/server/auth/password-policy";
import { hmac } from "@/server/crypto";
import { withSystem } from "@/server/db/context";
import { accounts, auditLog, consoleInvites, consoleOtps, sessions, users } from "@/server/db/schema";
import { OWNER_TURNSTILE, signedInOwner, stepUp, type OwnerSession } from "../support/cards";
import { freeConsoleSeats, restoreConsoleCaps, withConsoleCaps } from "../support/console";
import { makeOwnerAccount, makeUserAccount, uniqueEmail } from "../support/fixtures";
import { Client, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { expectNoMail, mailFor, waitForMail } from "../support/mailbox";
import { HIBP_DOWN_PASSWORD } from "../support/stub-server";

/**
 * Console accounts (console accounts D4-D7): only a superadmin manages console accounts; admins are
 * added by a hashed, single-use, 24-hour invite link; superadmins are added or promoted with a 6-digit
 * email code bound to the session; the seat caps hold in the database, also for parallel requests;
 * disabling or removing an account ends its sessions at once; every action is audited.
 */

afterAll(async () => {
  await restoreConsoleCaps();
  await stopBoss();
});

const NEW_PASSWORD = "copper lantern orchard window 81";
const secrets: string[] = [NEW_PASSWORD];

type Body = Record<string, unknown>;

/** A superadmin signed in with email + password and a fresh step-up. */
async function superadmin(): Promise<OwnerSession> {
  const session = await signedInOwner();
  await stepUp(session);
  return session;
}

const tokenOf = (text: string) => {
  const token = /accept-invite\?token=([A-Za-z0-9_-]+)/.exec(text)?.[1];
  if (!token) throw new Error("no invite link in the email");
  secrets.push(token);
  return token;
};
const codeOf = (text: string) => {
  const code = /enter this code: (\d{6})/.exec(text)?.[1];
  if (!code) throw new Error("no code in the email");
  secrets.push(code);
  return code;
};

async function invite(session: OwnerSession, email = uniqueEmail("new-admin"), name = "New Admin") {
  const started = Date.now();
  const res = await session.client.post<Body>("/api/owner/admins", { name, email });
  return { res, email, started };
}

async function inviteToken(email: string, after: number) {
  return tokenOf((await waitForMail(email, "console_invite", { after })).text);
}

const accept = (token: string, password = NEW_PASSWORD) => new Client().post<Body>("/api/console/invite/accept", { token, password });

const consoleSignIn = (email: string, password: string, client = new Client()) =>
  client.post<Body>("/api/auth/sign-in/email", { email, password }, { headers: OWNER_TURNSTILE });

async function userRow(id: string) {
  const [row] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, id)));
  return row;
}

async function audits(action: string, target: string) {
  return withSystem((tx) => tx.select().from(auditLog).where(and(eq(auditLog.action, action), eq(auditLog.target, target))));
}

/** The action was audited once with this actor and target. */
async function expectAudit(action: string, actorId: string, userId: string) {
  const rows = await audits(action, `user:${userId}`);
  expect(rows.length, action).toBeGreaterThanOrEqual(1);
  expect(rows.at(-1)!.actorId, action).toBe(actorId);
  expect(rows.at(-1)!.createdAt, action).toBeInstanceOf(Date);
  return rows.at(-1)!;
}

/** Lets the next code or invite be sent at once (the 60-second gap is tested on its own). */
const ageOtp = (userId: string) =>
  withSystem((tx) => tx.update(consoleOtps).set({ sentAt: sql`now() - interval '2 minutes'` }).where(eq(consoleOtps.userId, userId)));
const ageInvite = (userId: string) =>
  withSystem((tx) => tx.update(consoleInvites).set({ sentAt: sql`now() - interval '2 minutes'` }).where(eq(consoleInvites.userId, userId)));

/** Promote, disable, remove and demote take their target from the URL; invite sends name and email. */
const startPath = (intent: Body): [string, Body?] =>
  intent.kind === "invite" ? ["/api/owner/superadmins/start", intent] : [`/api/owner/admins/${String(intent.userId)}/${String(intent.kind)}/start`];
async function startOtp(session: OwnerSession, intent: Body) {
  const started = Date.now();
  const res = await session.client.post<Body>(...startPath(intent));
  return { res, started };
}
async function otpCode(session: OwnerSession, after: number) {
  return codeOf((await waitForMail(session.owner.email, "console_otp", { after })).text);
}
const confirm = (session: OwnerSession, code: string) => session.client.post<Body>("/api/owner/superadmins/confirm", { code });

/* ------------------------------------------------------------------------------------------------ */

describe("console-accounts: role checks", () => {
  const someId = randomUUID();
  const superOnly: [string, string, Body?][] = [
    ["GET", "/api/owner/admins"],
    ["POST", "/api/owner/admins", { name: "X", email: "x@example.test" }],
    ...["resend-invite", "cancel-invite", "disable", "enable", "remove", "demote"].map((a): [string, string] => ["POST", `/api/owner/admins/${someId}/${a}`]),
    ["POST", "/api/owner/superadmins/start", { kind: "invite", name: "X", email: "x@example.test" }],
    ...["promote", "disable", "remove", "demote"].map((a): [string, string] => ["POST", `/api/owner/admins/${someId}/${a}/start`]),
    ["POST", "/api/owner/superadmins/confirm", { code: "123456" }],
    ["GET", "/api/owner/audit"],
  ];
  const dayToDay = ["/api/owner/overview", "/api/owner/users", "/api/owner/batches", "/api/owner/codes"];
  const call = (client: Client, [method, path, body]: [string, string, Body?]) =>
    method === "GET" ? client.get<Body>(path) : client.post<Body>(path, body ?? {});

  it("an admin gets 403 superadmin_required on account management, codes and the audit log, even after step-up", async () => {
    const admin = await signedInOwner("admin");
    await stepUp(admin);
    for (const endpoint of superOnly) {
      const res = await call(admin.client, endpoint);
      expect(res.status, endpoint[1]).toBe(403);
      expect(res.body, endpoint[1]).toMatchObject({ code: "superadmin_required" });
    }
    for (const path of dayToDay) expect((await admin.client.get(path)).status, path).toBe(200);
    expect((await admin.client.get<{ user: { consoleRole: string } }>("/api/owner/me")).body.user.consoleRole).toBe("admin");
  });

  it("a shop user and a signed-out visitor get 404 on all of them", async () => {
    const shop = await makeUserAccount("active");
    const shopClient = new Client();
    expect((await shopClient.post("/api/auth/sign-in/account", { email: shop.email, password: shop.password })).status).toBe(200);
    for (const client of [shopClient, new Client()]) {
      for (const endpoint of superOnly) expect((await call(client, endpoint)).status, endpoint[1]).toBe(404);
      for (const path of dayToDay) expect((await client.get(path)).status, path).toBe(404);
    }
  });

  it("adding an admin needs step-up, and the body can't carry a role or an account id", async () => {
    const session = await signedInOwner();
    const before = await session.client.post<Body>("/api/owner/admins", { name: "A", email: uniqueEmail("no-stepup") });
    expect(before.status).toBe(403);
    expect(before.body).toMatchObject({ code: "step_up_required" });
    await stepUp(session);
    for (const extra of [{ role: "superadmin" }, { userId: randomUUID() }, { status: "approved" }]) {
      const res = await session.client.post<Body>("/api/owner/admins", { name: "A", email: uniqueEmail("extra"), ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    const start = await session.client.post<Body>("/api/owner/superadmins/start", { kind: "invite", name: "A", email: uniqueEmail("x"), role: "owner" });
    expect(start.status).toBe(400);
    // Promote takes its target only from the URL: an id in a body is refused on both start routes.
    const admin = await makeOwnerAccount({ role: "admin" });
    expect((await session.client.post("/api/owner/superadmins/start", { kind: "promote", userId: admin.id })).status).toBe(400);
    expect((await session.client.post(`/api/owner/admins/${admin.id}/promote/start`, { userId: randomUUID() })).status).toBe(400);
    expect((await userRow(admin.id))!.role).toBe("staff");
  });

  it("actions on a shop account or an unknown id answer 404", async () => {
    const session = await superadmin();
    const shop = await makeUserAccount("active");
    for (const id of [shop.id, randomUUID(), "not-a-uuid"]) {
      for (const action of ["disable", "remove", "demote", "resend-invite"]) {
        expect((await session.client.post(`/api/owner/admins/${id}/${action}`)).status, `${action} ${id}`).toBe(404);
      }
    }
    expect((await userRow(shop.id))!.status).toBe("approved");
    for (const id of [shop.id, randomUUID(), "not-a-uuid"]) {
      for (const action of ["promote", "disable", "remove", "demote"]) {
        expect((await session.client.post(`/api/owner/admins/${id}/${action}/start`)).status, `${action}/start ${id}`).toBe(404);
      }
    }
  });
});

describe("console-accounts: admin invites", () => {
  it("the invite email arrives, the token is stored only as a keyed hash, and accept sets the password without a session", async () => {
    const session = await superadmin();
    const { res, email, started } = await invite(session);
    expect(res.status).toBe(200);
    const id = res.body.id as string;
    const token = await inviteToken(email, started);
    const mail = mailFor(email, "console_invite").at(-1)!;
    expect(mail.text).toContain("added as an admin");

    const [row] = await withSystem((tx) => tx.select().from(consoleInvites).where(eq(consoleInvites.userId, id)));
    expect(row!.tokenHash.equals(hmac("invite", token))).toBe(true);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row!.expiresAt.getTime() - Date.now()).toBeGreaterThan(23 * 3600 * 1000);
    expect(await userRow(id)).toMatchObject({ role: "staff", status: "pending", emailVerified: false });
    await expectAudit("console.admin_invite", session.owner.id, id);

    // Before accepting, the email can't sign in (same answer as a wrong password).
    expect((await consoleSignIn(email, NEW_PASSWORD)).status).toBe(401);

    const check = await new Client().post<Body>("/api/console/invite/check", { token });
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({ ok: true, email, role: "admin" });

    const short = await accept(token, "fourteen chars");
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ code: "password_rejected" });

    const client = new Client();
    const done = await client.post<Body>("/api/console/invite/accept", { token, password: NEW_PASSWORD });
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ ok: true });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.userId, id)))).toHaveLength(0);
    expect(await userRow(id)).toMatchObject({ status: "approved", emailVerified: true });
    const [credential] = await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, id)));
    expect(credential!.password).toMatch(/^\$argon2id\$/);
    await expectAudit("console.invite_accept", id, id);

    const signIn = new Client();
    expect((await consoleSignIn(email, NEW_PASSWORD, signIn)).status).toBe(200);
    expect((await signIn.get<{ user: { consoleRole: string } }>("/api/owner/me")).body.user.consoleRole).toBe("admin");

    // Single use: the same link (and an unknown one) get the same answer.
    const reused = await accept(token);
    const unknown = await accept("A".repeat(43));
    for (const r of [reused, unknown, await new Client().post<Body>("/api/console/invite/check", { token })]) {
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: unknown.body.error, code: "invite_invalid" });
    }
  });

  it("an expired link is refused; 5 rejected passwords kill the link, and Resend invite sends a working one", async () => {
    const session = await superadmin();
    const a = await invite(session);
    const expiredToken = await inviteToken(a.email, a.started);
    await withSystem((tx) => tx.update(consoleInvites).set({ expiresAt: sql`now() - interval '1 minute'` }).where(eq(consoleInvites.userId, a.res.body.id as string)));
    expect((await accept(expiredToken)).body).toMatchObject({ code: "invite_invalid" });

    const b = await invite(session);
    const id = b.res.body.id as string;
    const token = await inviteToken(b.email, b.started);
    for (let i = 0; i < 5; i++) expect((await accept(token, "too short")).body, `try ${i + 1}`).toMatchObject({ code: "password_rejected" });
    expect((await accept(token)).body).toMatchObject({ code: "invite_invalid" });

    // The account is still Invited and keeps its seat; a new link gets its own 5 tries.
    expect(await userRow(id)).toMatchObject({ status: "pending" });
    await ageInvite(id);
    const resent = Date.now();
    expect((await session.client.post(`/api/owner/admins/${id}/resend-invite`)).status).toBe(200);
    const fresh = await inviteToken(b.email, resent);
    expect((await accept(fresh, "too short")).body).toMatchObject({ code: "password_rejected" });
    expect((await accept(fresh)).body).toEqual({ ok: true });
    expect(await userRow(id)).toMatchObject({ status: "approved" });
  });

  it("a breached-password check outage doesn't use up the link's tries", async () => {
    const session = await superadmin();
    const { res, email, started } = await invite(session);
    const token = await inviteToken(email, started);
    for (let i = 0; i < 6; i++) {
      const down = await accept(token, HIBP_DOWN_PASSWORD);
      expect(down.body, `try ${i + 1}`).toMatchObject({ code: "password_rejected", error: HIBP_UNAVAILABLE });
    }
    expect((await accept(token)).body).toEqual({ ok: true });
    expect(await userRow(res.body.id as string)).toMatchObject({ status: "approved" });
  });

  it("resend replaces the link (the old one stops working) and waits 60 seconds between links", async () => {
    const session = await superadmin();
    const { res, email, started } = await invite(session);
    const id = res.body.id as string;
    const first = await inviteToken(email, started);

    const tooSoon = await session.client.post<Body>(`/api/owner/admins/${id}/resend-invite`);
    expect(tooSoon.status).toBe(429);
    expect(Number(tooSoon.body.retryAfter)).toBeGreaterThan(0);

    await ageInvite(id);
    const resent = Date.now();
    expect((await session.client.post(`/api/owner/admins/${id}/resend-invite`)).status).toBe(200);
    const second = await inviteToken(email, resent);
    expect(second).not.toBe(first);
    expect((await accept(first)).body).toMatchObject({ code: "invite_invalid" });
    expect((await new Client().post("/api/console/invite/check", { token: second })).status).toBe(200);
    expect((await session.client.post(`/api/owner/admins/${id}/resend-invite`)).status).toBe(429);
    await expectAudit("console.invite_resend", session.owner.id, id);
  });

  it("cancel deletes the pending account and its link", async () => {
    const session = await superadmin();
    const { res, email, started } = await invite(session);
    const id = res.body.id as string;
    const token = await inviteToken(email, started);
    expect((await session.client.post(`/api/owner/admins/${id}/cancel-invite`)).status).toBe(200);
    expect(await userRow(id)).toBeUndefined();
    expect((await accept(token)).body).toMatchObject({ code: "invite_invalid" });
    await expectAudit("console.invite_cancel", session.owner.id, id);
    // The email is free again.
    expect((await invite(session, email)).res.status).toBe(200);
  });

  it("an email that already has an account gets 409 email_taken", async () => {
    const session = await superadmin();
    const shop = await makeUserAccount("active");
    const res = await session.client.post<Body>("/api/owner/admins", { name: "Taken", email: shop.email });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "email_taken" });
  });
});

describe("console-accounts: seat caps (2 admins, 2 superadmins, one superadmin always)", () => {
  let session: OwnerSession;
  beforeAll(async () => {
    session = await superadmin();
  });
  afterAll(restoreConsoleCaps);
  const fresh = async () => {
    await freeConsoleSeats([session.owner.id]);
    await withConsoleCaps(2, 2);
  };

  it("with 2 admins the 3rd invite gets 409 admin_limit; cancelling one frees the seat", async () => {
    await fresh();
    await makeOwnerAccount({ role: "admin" });
    const pending = await invite(session);
    expect(pending.res.status).toBe(200);
    const third = await invite(session);
    expect(third.res.status).toBe(409);
    expect(third.res.body).toEqual({ code: "admin_limit", error: "You already have 2 admins. Remove one first." });
    expect((await session.client.post(`/api/owner/admins/${pending.res.body.id as string}/cancel-invite`)).status).toBe(200);
    expect((await invite(session)).res.status).toBe(200);
  });

  it("two parallel invites with one seat left: one 200 and one 409", async () => {
    await fresh();
    await makeOwnerAccount({ role: "admin" });
    const results = await Promise.all([invite(session), invite(session)]);
    expect(results.map((r) => r.res.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.res.status === 409)!.res.body).toMatchObject({ code: "admin_limit" });
  });

  it("with 2 superadmins, adding or promoting one gets 409 superadmin_limit (at start and, if filled meanwhile, at confirm)", async () => {
    await fresh();
    const admin = await makeOwnerAccount({ role: "admin" });
    const start = await startOtp(session, { kind: "promote", userId: admin.id });
    expect(start.res.status).toBe(200);
    const code = await otpCode(session, start.started);
    // The second seat is taken before the code is entered: the database refuses the promotion.
    const other = await makeOwnerAccount();
    const late = await confirm(session, code);
    expect(late.status).toBe(409);
    expect(late.body).toEqual({ code: "superadmin_limit", error: "There are already 2 superadmins." });
    expect((await userRow(admin.id))!.role).toBe("staff");

    await ageOtp(session.owner.id);
    for (const intent of [{ kind: "promote", userId: admin.id }, { kind: "invite", name: "Third", email: uniqueEmail("third") }]) {
      const res = await session.client.post<Body>(...startPath(intent));
      expect(res.status, intent.kind).toBe(409);
      expect(res.body, intent.kind).toMatchObject({ code: "superadmin_limit" });
    }
    expect(other.id).toBeTruthy();
  });

  it("the only approved superadmin can't be disabled, demoted or removed (409 last_superadmin)", async () => {
    await fresh();
    for (const action of ["disable", "demote", "remove"]) {
      const res = await session.client.post<Body>(`/api/owner/admins/${session.owner.id}/${action}`);
      expect(res.status, action).toBe(409);
      expect(res.body, action).toEqual({ code: "last_superadmin", error: "There must always be at least one superadmin." });
    }
    expect(await userRow(session.owner.id)).toMatchObject({ role: "owner", status: "approved" });
    expect((await session.client.get("/api/owner/me")).status).toBe(200);
  });

  it("the list shows the accounts with seats and caps", async () => {
    await fresh();
    const admin = await makeOwnerAccount({ role: "admin" });
    const pending = await invite(session);
    const res = await session.client.get<{ accounts: { id: string; role: string; state: string; you: boolean; inviteExpiresAt: string | null }[]; seats: Body }>(
      "/api/owner/admins",
    );
    expect(res.status).toBe(200);
    expect(res.body.seats).toEqual({ admins: { used: 2, max: 2 }, superadmins: { used: 1, max: 2 } });
    const byId = new Map(res.body.accounts.map((a) => [a.id, a]));
    expect(byId.get(session.owner.id)).toMatchObject({ role: "superadmin", state: "active", you: true });
    expect(byId.get(admin.id)).toMatchObject({ role: "admin", state: "active", you: false });
    expect(byId.get(pending.res.body.id as string)).toMatchObject({ role: "admin", state: "invited" });
    expect(byId.get(pending.res.body.id as string)!.inviteExpiresAt).toBeTruthy();
  });
});

describe("console-accounts: superadmin email code", () => {
  it("start emails the code to the acting superadmin only; wrong codes count down and the 5th kills it", async () => {
    const session = await signedInOwner();
    const target = uniqueEmail("future-super");
    const start = await startOtp(session, { kind: "invite", name: "Future Super", email: target });
    expect(start.res.status).toBe(200);
    expect(start.res.body).toMatchObject({ ok: true, expiresIn: 600, resendIn: 60 });
    const code = await otpCode(session, start.started);
    expect(mailFor(target)).toHaveLength(0);
    const [row] = await withSystem((tx) => tx.select().from(consoleOtps).where(eq(consoleOtps.userId, session.owner.id)));
    expect(row!.codeHmac.equals(hmac("otp", session.owner.id, code))).toBe(true);
    expect(JSON.stringify(row)).not.toContain(code);
    await expectAudit("console.otp_sent", session.owner.id, session.owner.id);

    const wrong = code === "000000" ? "111111" : "000000";
    const first = await confirm(session, wrong);
    expect(first.status).toBe(400);
    expect(first.body).toEqual({ code: "otp_wrong", error: "That code isn't right. 4 tries left.", triesLeft: 4 });
    for (let i = 0; i < 3; i++) expect((await confirm(session, wrong)).body).toMatchObject({ code: "otp_wrong" });
    expect((await confirm(session, wrong)).body).toMatchObject({ code: "otp_dead" });
    expect((await confirm(session, code)).body).toMatchObject({ code: "otp_dead" });
    expect(await withSystem((tx) => tx.select().from(users).where(eq(users.email, target)))).toHaveLength(0);
  });

  it("a new code waits 60 seconds; at most 5 codes an hour", async () => {
    const session = await signedInOwner();
    const intent = { kind: "invite", name: "Later Super", email: uniqueEmail("later") };
    expect((await startOtp(session, intent)).res.status).toBe(200);
    const again = await startOtp(session, intent);
    expect(again.res.status).toBe(429);
    for (let i = 2; i <= 5; i++) {
      await ageOtp(session.owner.id);
      expect((await startOtp(session, intent)).res.status, `code ${i}`).toBe(200);
    }
    await ageOtp(session.owner.id);
    const sixth = await startOtp(session, intent);
    expect(sixth.res.status).toBe(429);
    expect(sixth.res.body.error).toBe("You've asked for 5 codes in the last hour. Try again later.");
  });

  it("an expired code, a used code and a code from another session are refused", async () => {
    const session = await signedInOwner();
    const other = new Client();
    expect((await consoleSignIn(session.owner.email, session.owner.password, other)).status).toBe(200);
    const otherSession: OwnerSession = { client: other, owner: session.owner };

    const target = uniqueEmail("next-super");
    let start = await startOtp(session, { kind: "invite", name: "Next Super", email: target });
    let code = await otpCode(session, start.started);
    await withSystem((tx) => tx.update(consoleOtps).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(consoleOtps.userId, session.owner.id)));
    expect((await confirm(session, code)).body).toMatchObject({ code: "otp_invalid" });

    await ageOtp(session.owner.id);
    start = await startOtp(session, { kind: "invite", name: "Next Super", email: target });
    code = await otpCode(session, start.started);
    expect((await confirm(otherSession, code)).body).toMatchObject({ code: "otp_invalid" });

    const ok = await confirm(session, code);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, action: "invite" });
    expect((await confirm(session, code)).body).toMatchObject({ code: "otp_invalid" });

    // The stored intent ran: a pending superadmin with an invite that says so.
    const invited = await withSystem((tx) => tx.select().from(users).where(eq(users.email, target)));
    expect(invited[0]).toMatchObject({ role: "owner", status: "pending" });
    const mail = await waitForMail(target, "console_invite", { after: start.started });
    expect(mail.text).toContain("added as a superadmin");
    const token = tokenOf(mail.text);
    await expectAudit("console.superadmin_invite", session.owner.id, invited[0]!.id);
    expect((await accept(token)).status).toBe(200);
    const signIn = new Client();
    expect((await consoleSignIn(target, NEW_PASSWORD, signIn)).status).toBe(200);
    expect((await signIn.get<{ user: { consoleRole: string } }>("/api/owner/me")).body.user.consoleRole).toBe("superadmin");
  });

  it("the right code promotes an admin to superadmin; the target can't be changed after the code was sent", async () => {
    const session = await signedInOwner();
    const admin = await makeOwnerAccount({ role: "admin" });
    const decoy = await makeOwnerAccount({ role: "admin" });
    const start = await startOtp(session, { kind: "promote", userId: admin.id });
    const code = await otpCode(session, start.started);
    // confirm takes only the code: a target in the body is refused.
    expect((await session.client.post("/api/owner/superadmins/confirm", { code, userId: decoy.id })).status).toBe(400);
    const ok = await confirm(session, code);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, action: "promote", id: admin.id });
    expect((await userRow(admin.id))!.role).toBe("owner");
    expect((await userRow(decoy.id))!.role).toBe("staff");
    await expectAudit("console.promote", session.owner.id, admin.id);
  });
});

describe("console-accounts: disable, enable, remove, demote", () => {
  it("disable ends the account's sessions at once; enable lets it sign in again", async () => {
    const session = await superadmin();
    const admin = await signedInOwner("admin");
    expect((await admin.client.get("/api/owner/me")).status).toBe(200);
    const res = await session.client.post<Body>(`/api/owner/admins/${admin.owner.id}/disable`);
    expect(res.status).toBe(200);
    expect(res.body.sessionsRevoked).toBe(1);
    expect((await admin.client.get("/api/owner/me")).status).toBe(404);
    expect(await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.userId, admin.owner.id)))).toHaveLength(0);
    expect((await consoleSignIn(admin.owner.email, admin.owner.password)).status).toBe(401);
    const entry = await expectAudit("console.disable", session.owner.id, admin.owner.id);
    expect(entry.meta).toMatchObject({ sessionsRevoked: 1 });

    expect((await session.client.post(`/api/owner/admins/${admin.owner.id}/disable`)).status).toBe(409);
    expect((await session.client.post(`/api/owner/admins/${admin.owner.id}/enable`)).status).toBe(200);
    expect((await consoleSignIn(admin.owner.email, admin.owner.password)).status).toBe(200);
    await expectAudit("console.enable", session.owner.id, admin.owner.id);
  });

  it("remove ends the sessions, deletes the password and frees the email for a new invite", async () => {
    const session = await superadmin();
    const admin = await signedInOwner("admin");
    expect((await session.client.post(`/api/owner/admins/${admin.owner.id}/remove`)).status).toBe(200);
    expect((await admin.client.get("/api/owner/me")).status).toBe(404);
    const row = await userRow(admin.owner.id);
    expect(row).toMatchObject({ status: "rejected", email: `removed-${admin.owner.id}@removed.invalid`, name: "Removed account" });
    expect(row!.erasedAt).toBeInstanceOf(Date);
    expect(await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, admin.owner.id)))).toHaveLength(0);
    expect((await consoleSignIn(admin.owner.email, admin.owner.password)).status).toBe(401);
    await expectAudit("console.remove", session.owner.id, admin.owner.id);
    // Removed accounts are gone from the list and from every action.
    const list = await session.client.get<{ accounts: { id: string }[] }>("/api/owner/admins");
    expect(list.body.accounts.map((a) => a.id)).not.toContain(admin.owner.id);
    expect((await session.client.post(`/api/owner/admins/${admin.owner.id}/enable`)).status).toBe(404);
    expect((await invite(session, admin.owner.email)).res.status).toBe(200);
  });

  it("demote (with the email code) makes a superadmin an admin at once, on its open session too", async () => {
    const session = await superadmin();
    const other = await signedInOwner();
    // Only these two hold a seat, so the change notice goes to them alone.
    await freeConsoleSeats([session.owner.id, other.owner.id]);
    expect((await other.client.get("/api/owner/admins")).status).toBe(200);
    const start = await startOtp(session, { kind: "demote", userId: other.owner.id });
    expect(start.res.status).toBe(200);
    expect((await confirm(session, await otpCode(session, start.started))).body).toEqual({ ok: true, action: "demote", id: other.owner.id });
    const after = await other.client.get<Body>("/api/owner/admins");
    expect(after.status).toBe(403);
    expect(after.body).toMatchObject({ code: "superadmin_required" });
    expect((await other.client.get("/api/owner/overview")).status).toBe(200);
    // Now an admin: Make admin again is refused, and the code is no longer needed for its other changes.
    expect((await session.client.post(`/api/owner/admins/${other.owner.id}/demote`)).status).toBe(409);
    expect((await session.client.post<Body>(`/api/owner/admins/${other.owner.id}/disable/start`)).body).toMatchObject({ code: "state" });
    const entry = await expectAudit("console.demote", session.owner.id, other.owner.id);
    expect(entry.meta).toMatchObject({ confirmedByEmail: true });
  });

  it("changing an admin, or your own account, needs no code and sends no change notice", async () => {
    const session = await superadmin();
    const admin = await makeOwnerAccount({ role: "admin" });
    const before = Date.now();
    expect((await session.client.post(`/api/owner/admins/${admin.id}/disable`)).status).toBe(200);
    expect((await session.client.post<Body>(`/api/owner/admins/${session.owner.id}/disable/start`)).body).toMatchObject({ code: "state" });
    await expectNoMail(admin.email, "console_account_changed", 3_000, before);
    expect(mailFor(session.owner.email, "console_account_changed")).toHaveLength(0);
  });
});

describe("console-accounts: another superadmin needs the email code", () => {
  const changeMail = async (to: string, after: number) => (await waitForMail(to, "console_account_changed", { after })).text;

  it("disable, remove and Make admin on another superadmin answer 403 otp_required, even after step-up", async () => {
    const session = await superadmin();
    const other = await signedInOwner();
    for (const action of ["disable", "remove", "demote"]) {
      const res = await session.client.post<Body>(`/api/owner/admins/${other.owner.id}/${action}`);
      expect(res.status, action).toBe(403);
      expect(res.body, action).toEqual({ code: "otp_required", error: "Changing another superadmin needs a code emailed to you." });
    }
    expect(await userRow(other.owner.id)).toMatchObject({ role: "owner", status: "approved", email: other.owner.email });
    expect((await other.client.get("/api/owner/admins")).status).toBe(200);
    expect(await audits("console.disable", `user:${other.owner.id}`)).toHaveLength(0);
    // An admin can't ask for one of these codes either.
    const admin = await signedInOwner("admin");
    expect((await admin.client.post<Body>(`/api/owner/admins/${other.owner.id}/disable/start`)).body).toMatchObject({ code: "superadmin_required" });
  });

  it("a missing or wrong code changes nothing; the right one disables, ends the sessions and emails the account and every superadmin", async () => {
    const session = await signedInOwner();
    const other = await signedInOwner();
    await freeConsoleSeats([session.owner.id, other.owner.id]);
    const start = await startOtp(session, { kind: "disable", userId: other.owner.id });
    expect(start.res.status).toBe(200);
    const code = await otpCode(session, start.started);
    expect((await waitForMail(session.owner.email, "console_otp", { after: start.started })).text).toContain("disable another superadmin");
    expect(mailFor(other.owner.email, "console_otp")).toHaveLength(0);

    expect((await session.client.post("/api/owner/superadmins/confirm", {})).status).toBe(400);
    expect((await session.client.post("/api/owner/superadmins/confirm", { code, userId: randomUUID() })).status).toBe(400);
    const wrong = await confirm(session, code === "000000" ? "111111" : "000000");
    expect(wrong.body).toMatchObject({ code: "otp_wrong", triesLeft: 4 });
    expect(await userRow(other.owner.id)).toMatchObject({ status: "approved" });
    expect((await other.client.get("/api/owner/me")).status).toBe(200);
    expect(mailFor(other.owner.email, "console_account_changed")).toHaveLength(0);
    // Another session of the same superadmin can't use the code.
    const second = new Client();
    expect((await consoleSignIn(session.owner.email, session.owner.password, second)).status).toBe(200);
    expect((await confirm({ client: second, owner: session.owner }, code)).body).toMatchObject({ code: "otp_invalid" });
    expect(await userRow(other.owner.id)).toMatchObject({ status: "approved" });

    const ok = await confirm(session, code);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, action: "disable", id: other.owner.id });
    expect(await userRow(other.owner.id)).toMatchObject({ status: "suspended" });
    expect((await other.client.get("/api/owner/me")).status).toBe(404);
    expect(await withSystem((tx) => tx.select().from(sessions).where(eq(sessions.userId, other.owner.id)))).toHaveLength(0);
    const entry = await expectAudit("console.disable", session.owner.id, other.owner.id);
    expect(entry.meta).toMatchObject({ confirmedByEmail: true, sessionsRevoked: 1 });
    expect((await confirm(session, code)).body).toMatchObject({ code: "otp_invalid" });

    const toTarget = await changeMail(other.owner.email, start.started);
    expect(toTarget).toContain("Your owner console account was disabled by Owner at");
    expect(toTarget).toContain("You can't sign in until a superadmin enables it again.");
    const toActor = await changeMail(session.owner.email, start.started);
    expect(toActor).toContain("The owner console account of Owner was disabled by Owner at");
  });

  it("the right code removes another superadmin; the notice goes to its old address", async () => {
    const session = await signedInOwner();
    const other = await signedInOwner();
    await freeConsoleSeats([session.owner.id, other.owner.id]);
    const start = await startOtp(session, { kind: "remove", userId: other.owner.id });
    expect(start.res.status).toBe(200);
    const ok = await confirm(session, await otpCode(session, start.started));
    expect(ok.body).toEqual({ ok: true, action: "remove", id: other.owner.id });
    expect(await userRow(other.owner.id)).toMatchObject({ status: "rejected", name: "Removed account", email: `removed-${other.owner.id}@removed.invalid` });
    expect((await other.client.get("/api/owner/me")).status).toBe(404);
    expect((await consoleSignIn(other.owner.email, other.owner.password)).status).toBe(401);
    const entry = await expectAudit("console.remove", session.owner.id, other.owner.id);
    expect(entry.meta).toMatchObject({ confirmedByEmail: true });
    expect(await changeMail(other.owner.email, start.started)).toContain("Your owner console account was removed by Owner at");
    expect(await changeMail(session.owner.email, start.started)).toContain("was removed by Owner at");
  });

  it("the code needs another superadmin, and disable needs an active one", async () => {
    const session = await signedInOwner();
    const admin = await makeOwnerAccount({ role: "admin" });
    for (const action of ["disable", "remove", "demote"]) {
      const res = await session.client.post<Body>(`/api/owner/admins/${admin.id}/${action}/start`);
      expect(res.status, action).toBe(409);
      expect(res.body, action).toEqual({ code: "state", error: "Only changes to another superadmin need an email code." });
    }
    const other = await makeOwnerAccount();
    await withSystem((tx) => tx.update(users).set({ status: "suspended" }).where(eq(users.id, other.id)));
    expect((await session.client.post<Body>(`/api/owner/admins/${other.id}/disable/start`)).body).toMatchObject({ code: "state" });
    expect(mailFor(session.owner.email, "console_otp")).toHaveLength(0);
  });

  it("no token, code or password ends up in a log, a job row or the audit log", async () => {
    await expectNoLeaks(secrets);
  });
});
