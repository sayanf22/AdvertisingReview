import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { formatId } from "@/lib/codes";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { accounts, approvalCodes, auditLog, profiles, qrCodes, users } from "@/server/db/schema";
import {
  cardRow,
  download,
  makeCard,
  makeProfile,
  readPrintFile,
  scan,
  sendSignup,
  signedInOwner,
  signupBody,
  stepUp,
  waitForBatch,
  type OwnerSession,
} from "../support/cards";
import { makeUserAccount, uniqueEmail } from "../support/fixtures";
import { Client, PENDING_COOKIE, SESSION_COOKIE } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { waitForMail } from "../support/mailbox";

afterAll(async () => {
  await stopBoss();
});

const appUrl = () => inject("stack").baseUrl;
const secrets: string[] = [];

type UserRow = {
  id: string;
  email: string;
  status: string;
  slug: string | null;
  activatedAt: string | null;
  name: string;
  phone: string | null;
  displayName: string;
  createdAt: string;
  card: { publicId: string; status: string; batch: { code: string }; signupsUsed: number; signupLimit: number } | null;
  signup: { createdAt: string; device: string } | null;
  awaitingCode: boolean;
};

const NOT_SETTABLE = { error: "This card can't be set up right now. Please contact the shop." };

async function findUser(session: OwnerSession, email: string, status?: string): Promise<UserRow | undefined> {
  const res = await session.client.get<{ users: UserRow[] }>(`/api/owner/users?${status ? `status=${status}&` : ""}q=${encodeURIComponent(email)}`);
  expect(res.status).toBe(200);
  return res.body.users.find((u) => u.email === email);
}

/** A sign-up request for a new email from `card`'s set-up screen; returns the new user's id. */
async function signUp(card: { publicId: string }, email = uniqueEmail("signup")) {
  expect((await sendSignup(new Client(), card.publicId, email)).status).toBe(200);
  const [row] = await withSystem((tx) => tx.select({ id: users.id }).from(users).where(eq(users.email, email)));
  return { id: row!.id, email };
}

describe("owner: access", () => {
  const uuid = randomUUID();
  const endpoints: [string, string][] = [
    ["GET", "/api/owner/batches"],
    ["POST", "/api/owner/batches"],
    ["GET", `/api/owner/batches/${uuid}`],
    ["POST", `/api/owner/batches/${uuid}/print-file`],
    ["GET", `/api/owner/batches/${uuid}/export`],
    ["GET", "/api/owner/users"],
    ...["approve", "resend-code", "cancel-approval", "reject", "hold", "suspend", "reactivate"].map((a): [string, string] => ["POST", `/api/owner/users/${uuid}/${a}`]),
    ["GET", "/api/owner/codes"],
    ["POST", "/api/owner/codes/0123456789AB/release"],
    ["POST", "/api/owner/codes/0123456789AB/deactivate"],
    ["POST", "/api/owner/codes/0123456789AB/replace"],
    ["GET", "/api/owner/overview"],
    ["GET", "/api/owner/businesses"],
    ["GET", "/api/owner/audit"],
    ["GET", "/api/owner/me"],
    ["GET", "/api/owner/guide/o-overview-d.webp"],
    // Removed with Sell (FEAT-0): 404 for everyone, owners included (tests/api/cards.test.ts).
    ["GET", "/api/owner/sales/recent"],
    ["POST", "/api/staff/sell"],
  ];

  it("guide screenshots are served only to the owner, and only by their exact name", async () => {
    const session = await signedInOwner();
    const shot = await session.client.get("/api/owner/guide/o-overview-d.webp");
    expect(shot.status).toBe(200);
    expect(shot.headers.get("content-type")).toBe("image/webp");
    for (const name of ["..%2Fpackage.json", "c-scan-m.webp", "o-nothing-d.webp"]) {
      expect((await session.client.get(`/api/owner/guide/${name}`)).status, name).toBe(404);
    }
  });

  it("every owner endpoint answers 404 without a session and with a user session", async () => {
    const user = await makeUserAccount("active");
    const signedIn = new Client();
    expect((await signedIn.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);
    expect(signedIn.cookies.has(SESSION_COOKIE)).toBe(true);
    for (const client of [new Client(), signedIn]) {
      for (const [method, path] of endpoints) {
        const res = await client.request(method, path, method === "POST" ? { body: {} } : {});
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    }
  });

  it("a cross-site POST is refused (403), also with an owner session", async () => {
    const session = await signedInOwner();
    const evil = { origin: "https://evil.example" };
    expect((await session.client.post("/api/owner/batches", { name: "x", count: 1 }, evil)).status).toBe(403);
    expect((await session.client.post("/api/owner/step-up", { code: "123456" }, evil)).status).toBe(403);
    expect((await session.client.post(`/api/owner/batches/${randomUUID()}/print-file`, {}, evil)).status).toBe(403);
    expect((await session.client.post("/api/owner/batches", { name: "x", count: 1 }, { origin: "null" })).status).toBe(403);
    for (const path of ["/api/claim/signup", "/api/scan/verify"]) {
      expect((await new Client().post(path, {}, evil)).status, path).toBe(403);
    }
  });

  it("me: account, session expiry and step-up state; sensitive actions say step_up_required", async () => {
    const session = await signedInOwner();
    const before = await session.client.get<{ user: { email: string; role: string }; stepUp: { fresh: boolean } }>("/api/owner/me");
    expect(before.body).toMatchObject({ user: { email: session.owner.email, role: "owner" }, stepUp: { fresh: false } });
    const pending = await makeUserAccount("pending");
    const refused = await session.client.post(`/api/owner/users/${pending.id}/approve`);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ code: "step_up_required", error: "Enter the code from your authenticator app to continue." });
    await stepUp(session);
    const after = await session.client.get<{ stepUp: { fresh: boolean; until: string } }>("/api/owner/me");
    expect(after.body.stepUp.fresh).toBe(true);
    expect(Date.parse(after.body.stepUp.until) - Date.now()).toBeGreaterThan(9 * 60_000);
    secrets.push(pending.email);
  });
});

describe("owner: the full card journey", () => {
  it("batch → print file → in stock → scan → sign-up (no card code) → owner checks name, phone, email → approve → approval code → first sign-in → bound", async () => {
    const session = await signedInOwner();
    await stepUp(session);

    // Batch of 10, printed.
    const created = await session.client.post<{ id: string; code: string }>("/api/owner/batches", { name: "Journey batch", count: 10 });
    expect(created.status).toBe(202);
    await waitForBatch(session.client, created.body.id);
    const card0 = await cardRow(
      readPrintFile((await download(session.client, "POST", `/api/owner/batches/${created.body.id}/print-file`)).bytes).rows[0]!.printedId.replace(/-/g, "").slice(2),
    );
    const card = { publicId: card0.publicId };

    // Not in stock yet: a scan shows the set-up screen ("isn't ready yet"), and a request is refused.
    expect((await scan(`/q/${card.publicId}`)).location).toBe(`${appUrl()}/setup/${card.publicId}`);
    expect((await sendSignup(new Client(), card.publicId, uniqueEmail("early"))).body).toEqual(NOT_SETTABLE);
    // Printed: the cards go on the shelf, ready to be set up. There is no sale step.
    expect((await session.client.post(`/api/owner/batches/${created.body.id}/stock`)).status).toBe(200);

    // Whoever has the card sends the request.
    const email = uniqueEmail("journey");
    const password = "harbour violet sparrow candle 77";
    secrets.push(email, password);
    expect((await sendSignup(new Client(), formatId(card.publicId), email, { businessName: "Journey Sweets", phone: "+91 91234 56789" })).body).toEqual({ ok: true });
    expect((await cardRow(card.publicId)).status).toBe("claim_pending");
    expect((await scan(`/q/${card.publicId}`)).location).toBe(`${appUrl()}/setup/${card.publicId}`);

    // The owner sees who it is before approving: name, phone number, email, card, time, device.
    const pending = (await findUser(session, email, "pending"))!;
    expect(pending).toMatchObject({
      status: "pending",
      name: "Rakesh Mehra",
      phone: "+919123456789",
      displayName: "Journey Sweets",
      card: { publicId: card.publicId, status: "claim_pending", batch: { code: created.body.code }, signupsUsed: 1, signupLimit: 3 },
      signup: { device: "Other browser on other OS" },
      awaitingCode: false,
    });
    expect(Date.parse(pending.signup!.createdAt)).toBeGreaterThan(Date.now() - 5 * 60_000);
    // Found by phone number too.
    const byPhone = await session.client.get<{ users: UserRow[] }>("/api/owner/users?status=pending&q=91234%2056789");
    expect(byPhone.body.users.map((u) => u.email)).toContain(email);

    // Approve (step-up done): the code is only in the email.
    const started = Date.now();
    const approved = await session.client.post<{ ok: true; slug: string }>(`/api/owner/users/${pending.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ ok: true, status: "approved", slug: expect.stringMatching(/^journey-sweets(-\d+)?$/), card: { publicId: card.publicId } });
    const mail = await waitForMail(email, "approval_code", { after: started, timeoutMs: 60_000 });
    const approvalCode = /code: (\d{6})/.exec(mail.text)![1]!;
    secrets.push(approvalCode);
    expect(JSON.stringify(approved.body)).not.toContain(approvalCode);
    expect(await findUser(session, email, "approved")).toMatchObject({ awaitingCode: true, slug: approved.body.slug });
    const [profile] = await withSystem((tx) => tx.select().from(profiles).where(eq(profiles.userId, pending.id)));
    expect(profile).toMatchObject({ slug: approved.body.slug, qrId: (await cardRow(card.publicId)).id, draft: null, published: null });
    expect((await session.client.post(`/api/owner/users/${pending.id}/approve`)).status).toBe(409);

    // First sign-in: password, then the approval code; the card is bound for good.
    const user = new Client();
    const signIn = await user.post("/api/auth/sign-in/account", { email, password });
    expect(signIn.body).toEqual({ state: "needs-code", email });
    expect(user.cookies.has(PENDING_COOKIE)).toBe(true);
    const verified = await user.post("/api/auth/verify-approval", { code: approvalCode });
    expect(verified.body).toEqual({ ok: true, email });
    expect(user.cookies.has(SESSION_COOKIE)).toBe(true);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "active", accountId: pending.id });
    const active = (await findUser(session, email, "approved"))!;
    expect(active.activatedAt).not.toBeNull();
    expect(active.awaitingCode).toBe(false);
    expect(active.card).toMatchObject({ status: "active", publicId: card.publicId });

    // Not published yet: the card still opens the set-up screen ("Coming soon"); publishing is phase D.
    expect((await scan(`/q/${card.publicId}`)).location).toBe(`${appUrl()}/setup/${card.publicId}`);

    // The Codes list names the card after the business and shows the account's email.
    const listed = await session.client.get<{ codes: { publicId: string; title: string | null; email: string | null }[] }>(
      `/api/owner/codes?q=${encodeURIComponent(email)}`,
    );
    expect(listed.body.codes).toEqual([expect.objectContaining({ publicId: card.publicId, title: "Journey Sweets", email })]);

    // No console answer contains the approval code.
    const texts: string[] = [];
    for (const path of ["/api/owner/users?limit=200", `/api/owner/codes?batch=${created.body.id}&limit=100`, "/api/owner/overview", "/api/owner/audit?limit=200", "/api/owner/batches"]) {
      texts.push(JSON.stringify((await session.client.get(path)).body));
    }
    expect(texts.join("\n")).not.toContain(approvalCode);
    await expectNoLeaks(secrets);
  });
});

describe("owner: decisions on sign-ups, accounts and cards", () => {
  let session: OwnerSession;
  beforeAll(async () => {
    session = await signedInOwner();
    await stepUp(session);
  });

  it("resend code (step-up): a new code replaces the old one; once a minute", async () => {
    const user = await makeUserAccount("approved");
    const [before] = await withSystem((tx) => tx.select().from(approvalCodes).where(eq(approvalCodes.userId, user.id)));
    const started = Date.now();
    const res = await session.client.post(`/api/owner/users/${user.id}/resend-code`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, waitFor: 60 });
    const mail = await waitForMail(user.email, "approval_code", { after: started, timeoutMs: 60_000 });
    const code = /code: (\d{6})/.exec(mail.text)![1]!;
    secrets.push(code, user.approvalCode!);
    const [after] = await withSystem((tx) => tx.select().from(approvalCodes).where(eq(approvalCodes.userId, user.id)));
    expect(after!.codeHmac.equals(before!.codeHmac)).toBe(false);
    expect(after!.tries).toBe(0);
    const again = await session.client.post(`/api/owner/users/${user.id}/resend-code`);
    expect(again.status).toBe(429);
    expect(again.body).toMatchObject({ error: "Please wait a moment before asking again." });
    // Only for an approved account still waiting for its code.
    const active = await makeUserAccount("active");
    expect((await session.client.post(`/api/owner/users/${active.id}/resend-code`)).status).toBe(409);
  });

  it("reject deletes the sign-up and puts the card back in stock; the 3rd rejection holds the card, so a 4th sign-up is refused", async () => {
    const card = await makeCard("in_stock");
    const statuses: string[] = [];
    for (let i = 0; i < 3; i++) {
      const signup = await signUp(card);
      const res = await session.client.post<{ card: { status: string } }>(`/api/owner/users/${signup.id}/reject`);
      expect(res.status).toBe(200);
      statuses.push(res.body.card.status);
      expect(await withSystem((tx) => tx.select().from(users).where(eq(users.id, signup.id)))).toHaveLength(0);
      expect(await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, signup.id)))).toHaveLength(0);
    }
    expect(statuses).toEqual(["in_stock", "in_stock", "held"]);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "held", signupsUsed: 3, claimId: null });
    const fourth = await sendSignup(new Client(), card.publicId, uniqueEmail("fourth"));
    expect(fourth.status).toBe(409);
    expect(fourth.body).toEqual(NOT_SETTABLE);
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `qr:${card.publicId}`)));
    expect(audits.map((a) => a.action)).toContain("card.hold");
  });

  it("cancel approval (step-up): an approved account that never entered its code is deleted and its card goes back in stock", async () => {
    const card = await makeCard("in_stock");
    // The buyer mistyped the email: the approval code goes to that inbox.
    const signup = await signUp(card);
    const started = Date.now();
    expect((await session.client.post(`/api/owner/users/${signup.id}/approve`)).status).toBe(200);
    const mail = await waitForMail(signup.email, "approval_code", { after: started, timeoutMs: 60_000 });
    const code = /code: (\d{6})/.exec(mail.text)![1]!;
    secrets.push(code, signup.email);
    const password = signupBody(signup.email).password;
    const buyer = new Client();
    expect((await buyer.post("/api/auth/sign-in/account", { email: signup.email, password })).body).toMatchObject({ state: "needs-code" });

    // Without a fresh step-up: refused, nothing changes.
    const fresh = await signedInOwner();
    const refused = await fresh.client.post(`/api/owner/users/${signup.id}/cancel-approval`);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "step_up_required" });
    expect((await cardRow(card.publicId)).status).toBe("approved");

    const res = await session.client.post(`/api/owner/users/${signup.id}/cancel-approval`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, card: { publicId: card.publicId, status: "in_stock" } });
    expect(await withSystem((tx) => tx.select().from(users).where(eq(users.id, signup.id)))).toHaveLength(0);
    expect(await withSystem((tx) => tx.select().from(profiles).where(eq(profiles.userId, signup.id)))).toHaveLength(0);
    expect(await withSystem((tx) => tx.select().from(approvalCodes).where(eq(approvalCodes.userId, signup.id)))).toHaveLength(0);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "in_stock", claimId: null, accountId: null, signupsUsed: 1 });
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `user:${signup.id}`)));
    expect(audits.find((a) => a.action === "user.cancel_approval")?.meta).toEqual({ qr: card.publicId, card: "in_stock" });

    // The emailed code is dead, and the password no longer signs in.
    expect((await buyer.post("/api/auth/verify-approval", { code })).status).toBe(401);
    expect((await new Client().post("/api/auth/sign-in/account", { email: signup.email, password })).status).toBe(401);
    // The buyer signs up again from the card; the email is free again.
    await signUp(card, signup.email);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "claim_pending", signupsUsed: 2 });

    // Only for an approved account still waiting for its code.
    const active = await makeUserAccount("active");
    const pending = await makeUserAccount("pending");
    for (const id of [active.id, pending.id]) {
      const no = await session.client.post(`/api/owner/users/${id}/cancel-approval`);
      expect(no.status).toBe(409);
      expect(no.body).toEqual({ error: "Only an approved account that hasn't entered its code yet can be cancelled." });
    }
    expect((await cardRow(active.publicId)).status).toBe("active");
  });

  it("cancelling the approval of a card's last allowed sign-up puts the card On hold", async () => {
    const user = await makeUserAccount("approved");
    secrets.push(user.approvalCode!);
    await withSystem((tx) => tx.update(qrCodes).set({ signupsUsed: 3 }).where(eq(qrCodes.id, user.cardId)));
    const res = await session.client.post(`/api/owner/users/${user.id}/cancel-approval`);
    expect(res.body).toEqual({ ok: true, card: { publicId: user.publicId, status: "held" } });
    expect(await cardRow(user.publicId)).toMatchObject({ status: "held", claimId: null, accountId: null });
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `qr:${user.publicId}`)));
    expect(audits.map((a) => a.action)).toContain("card.hold");
    expect(await withSystem((tx) => tx.select().from(users).where(eq(users.id, user.id)))).toHaveLength(0);
  });

  it("hold (fraud): card On hold, user rejected and unable to sign in; release puts the card back in stock", async () => {
    const card = await makeCard("in_stock");
    const signup = await signUp(card);
    const held = await session.client.post(`/api/owner/users/${signup.id}/hold`);
    expect(held.body).toEqual({ ok: true, card: { publicId: card.publicId, status: "held" } });
    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, signup.id)));
    expect(user!.status).toBe("rejected");
    expect(await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, signup.id)))).toHaveLength(0);
    const signIn = await new Client().post("/api/auth/sign-in/account", { email: signup.email, password: signupBody(signup.email).password });
    expect(signIn.status).toBe(401);
    expect((await findUser(session, signup.email, "rejected"))?.card?.status).toBe("held");

    expect((await session.client.post(`/api/owner/codes/${card.publicId}/release`)).body).toEqual({ ok: true, card: { publicId: card.publicId, status: "in_stock" } });
    expect(await cardRow(card.publicId)).toMatchObject({ status: "in_stock", signupsUsed: 0, claimId: null });
    expect((await session.client.post(`/api/owner/codes/${card.publicId}/release`)).status).toBe(409);
    // The card can be set up again.
    await signUp(card);
    expect((await cardRow(card.publicId)).status).toBe("claim_pending");
  });

  it("deactivate puts a card in stock (or a legacy sold one) On hold; release puts it back in stock", async () => {
    const stock = await makeCard("in_stock");
    const sold = await makeCard("sold");
    for (const card of [stock, sold]) {
      const off = await session.client.post(`/api/owner/codes/${card.publicId}/deactivate`);
      expect(off.body).toEqual({ ok: true, card: { publicId: card.publicId, status: "held" } });
      // Nobody can set it up while it is off.
      expect((await sendSignup(new Client(), card.publicId, uniqueEmail("off"))).body).toEqual(NOT_SETTABLE);
      expect((await session.client.post(`/api/owner/codes/${card.publicId}/deactivate`)).status).toBe(409);
      const on = await session.client.post(`/api/owner/codes/${card.publicId}/release`);
      expect(on.body).toEqual({ ok: true, card: { publicId: card.publicId, status: "in_stock" } });
    }
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `qr:${stock.publicId}`)));
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["card.deactivate", "card.release"]));
    // A card that opens a page is suspended through its account, not here.
    const active = await makeUserAccount("active");
    expect((await session.client.post(`/api/owner/codes/${active.publicId}/deactivate`)).status).toBe(409);
    expect((await cardRow(active.publicId)).status).toBe("active");
  });

  it("the card list separates active cards from the rest, names them by business or person and shows the email", async () => {
    const active = await makeUserAccount("active", { phone: "+919988776655" });
    const card = await makeCard("in_stock");
    const signup = await signUp(card);
    const list = async (query: string) =>
      (await session.client.get<{ codes: { publicId: string; status: string; title: string | null; email: string | null }[] }>(`/api/owner/codes?${query}`)).body.codes;
    expect(await list(`group=active&q=${active.publicId}`)).toEqual([expect.objectContaining({ publicId: active.publicId, title: active.businessName, email: active.email })]);
    expect(await list(`group=inactive&q=${active.publicId}`)).toEqual([]);
    expect(await list(`group=inactive&q=${card.publicId}`)).toEqual([
      expect.objectContaining({ status: "claim_pending", title: signupBody(signup.email).businessName, email: signup.email }),
    ]);
    // Found by email or phone number, the account's and the waiting sign-up's.
    expect((await list(`q=${encodeURIComponent(active.email)}`)).map((c) => c.publicId)).toEqual([active.publicId]);
    expect((await list("q=99887%2076655")).map((c) => c.publicId)).toContain(active.publicId);
    expect((await list(`q=${encodeURIComponent(signup.email)}`)).map((c) => c.publicId)).toEqual([card.publicId]);
    // A personal page is named after the person.
    await withSystem((tx) => tx.update(users).set({ kind: "personal" }).where(eq(users.id, active.id)));
    expect(await list(`group=active&q=${active.publicId}`)).toEqual([expect.objectContaining({ title: active.name })]);
    // Legacy sold cards are listed and counted as in stock.
    const legacy = await makeCard("sold");
    const inBatch = await session.client.get<{ codes: { status: string }[]; counts: Record<string, number> }>(`/api/owner/codes?batch=${legacy.batchId}`);
    expect(inBatch.body).toMatchObject({ codes: [{ status: "in_stock" }], counts: { in_stock: 1, sold: 0 } });
    expect((await session.client.get("/api/owner/codes?group=everything")).status).toBe(400);
  });

  it("users and live pages are found by email, phone number or name", async () => {
    const user = await makeUserAccount("active", { phone: "+918877665544" });
    const profile = await makeProfile({ id: user.id, cardId: user.cardId, businessName: user.businessName });
    for (const q of [user.email, "88776 65544", "+91 88776-65544"]) {
      const found = await session.client.get<{ users: { id: string }[] }>(`/api/owner/users?q=${encodeURIComponent(q)}`);
      expect(found.body.users.map((u) => u.id), q).toContain(user.id);
      const pages = await session.client.get<{ businesses: { slug: string }[] }>(`/api/owner/businesses?q=${encodeURIComponent(q)}`);
      expect(pages.body.businesses.map((b) => b.slug), q).toContain(profile.slug);
    }
  });
  it("suspend ends every session and stops the card opening the page; reactivate brings both back", async () => {
    const user = await makeUserAccount("active");
    const profile = await makeProfile({ id: user.id, cardId: user.cardId, businessName: user.businessName });
    const page = `${appUrl()}/p/${profile.slug}`;
    expect((await scan(`/q/${user.publicId}`)).location).toBe(page);
    const shop = new Client();
    expect((await shop.post("/api/auth/sign-in/account", { email: user.email, password: user.password })).status).toBe(200);
    expect((await shop.get("/api/auth/get-session")).body).not.toBeNull();

    const suspended = await session.client.post(`/api/owner/users/${user.id}/suspend`);
    expect(suspended.body).toEqual({ ok: true, status: "suspended", cards: [user.publicId] });
    expect((await shop.get("/api/auth/get-session")).body).toBeNull();
    expect((await scan(`/q/${user.publicId}`)).location).toBe(`${appUrl()}/setup/${user.publicId}`);
    expect((await cardRow(user.publicId)).status).toBe("suspended");
    expect((await session.client.post(`/api/owner/users/${user.id}/suspend`)).status).toBe(409);

    const back = await session.client.post(`/api/owner/users/${user.id}/reactivate`);
    expect(back.body).toEqual({ ok: true, status: "approved", cards: [user.publicId] });
    expect((await scan(`/q/${user.publicId}`)).location).toBe(page);
  });

  it("replace a damaged card (step-up): old retired for good, the new in-stock card opens the same page", async () => {
    const user = await makeUserAccount("active");
    const profile = await makeProfile({ id: user.id, cardId: user.cardId, businessName: user.businessName });
    const spare = await makeCard("in_stock");
    const notReady = await makeCard("generated");
    const body = { newPublicId: formatId(spare.publicId), reason: "Card cracked at the counter" };

    const fresh = await signedInOwner();
    expect((await fresh.client.post(`/api/owner/codes/${user.publicId}/replace`, body)).status).toBe(403);
    expect((await session.client.post(`/api/owner/codes/${user.publicId}/replace`, { ...body, reason: "no" })).status).toBe(400);
    expect((await session.client.post(`/api/owner/codes/${user.publicId}/replace`, { ...body, newPublicId: notReady.publicId })).status).toBe(409);

    const res = await session.client.post(`/api/owner/codes/${user.publicId}/replace`, body);
    expect(res.body).toEqual({ ok: true, old: { publicId: user.publicId, status: "retired" }, new: { publicId: spare.publicId, status: "active" } });
    expect(await cardRow(user.publicId)).toMatchObject({ status: "retired", accountId: user.id });
    expect(await cardRow(spare.publicId)).toMatchObject({ status: "active", accountId: user.id });
    const [moved] = await withSystem((tx) => tx.select().from(profiles).where(eq(profiles.id, profile.id)));
    expect(moved!.qrId).toBe(spare.id);
    expect((await scan(`/q/${user.publicId}`)).location).toBe(`${appUrl()}/setup/${user.publicId}`);
    expect((await scan(`/q/${spare.publicId}`)).location).toBe(`${appUrl()}/p/${profile.slug}`);

    // A retired card is never bound again.
    const another = await makeCard("in_stock");
    expect((await session.client.post(`/api/owner/codes/${user.publicId}/replace`, { ...body, newPublicId: another.publicId })).status).toBe(409);
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.actorId, session.owner.id)));
    expect(audits.filter((a) => a.target === `qr:${user.publicId}`).map((a) => a.action)).toContain("card.retire");
    expect(audits.filter((a) => a.target === `qr:${spare.publicId}`).map((a) => a.action)).toContain("card.replace");
  });

  it("codes list: filters, search and counts", async () => {
    const held = await makeCard("held");
    const byId = await session.client.get<{ codes: { publicId: string; status: string }[]; total: number; counts: Record<string, number> }>(
      `/api/owner/codes?q=${encodeURIComponent(formatId(held.publicId))}`,
    );
    expect(byId.status).toBe(200);
    expect(byId.body.codes.map((c) => c.publicId)).toEqual([held.publicId]);
    expect(byId.body.counts.all).toBeGreaterThan(0);
    const onHold = await session.client.get<{ codes: { status: string }[] }>("/api/owner/codes?status=held&limit=100");
    expect(onHold.body.codes.every((c) => c.status === "held")).toBe(true);
    const inBatch = await session.client.get<{ codes: unknown[]; total: number; counts: Record<string, number> }>(`/api/owner/codes?batch=${held.batchId}`);
    expect(inBatch.body).toMatchObject({ total: 1, counts: { all: 1, held: 1 } });
    expect((await session.client.get("/api/owner/codes?status=nope")).status).toBe(400);
    expect((await session.client.get("/api/owner/codes?unknown=1")).status).toBe(400);
  });

  it("overview, businesses and audit answer for the console", async () => {
    const overview = await session.client.get<{ cards: { total: number; byStatus: Record<string, number> }; pendingSignups: number; pending: unknown[]; recentBatches: unknown[] }>(
      "/api/owner/overview",
    );
    expect(overview.status).toBe(200);
    expect(overview.body.cards.total).toBeGreaterThan(0);
    expect(overview.body.recentBatches.length).toBeLessThanOrEqual(4);
    expect(overview.body.pending.length).toBeLessThanOrEqual(4);

    const user = await makeUserAccount("active");
    const profile = await makeProfile({ id: user.id, cardId: user.cardId, businessName: user.businessName });
    const list = await session.client.get<{ businesses: { slug: string; name: string; card: { publicId: string }; links: unknown[] }[] }>(
      `/api/owner/businesses?q=${encodeURIComponent(user.businessName)}`,
    );
    const found = list.body.businesses.find((b) => b.slug === profile.slug)!;
    expect(found).toMatchObject({ name: user.businessName, card: { publicId: user.publicId } });

    const audit = await session.client.get<{ entries: { action: string; at: string }[] }>("/api/owner/audit?limit=5");
    expect(audit.body.entries.length).toBeLessThanOrEqual(5);
    expect(audit.body.entries[0]!.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks(secrets);
  });
});
