import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { formatCardCode, formatId } from "@/lib/codes";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { accounts, approvalCodes, auditLog, profiles, qrCodes, users } from "@/server/db/schema";
import {
  cardRow,
  download,
  enterCode,
  makeCard,
  makeProfile,
  readPrintFile,
  scan,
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
  card: { publicId: string; status: string; batch: { code: string }; soldBy: string | null; signupsUsed: number; signupLimit: number } | null;
  signup: { cardCodeChecked: boolean; device: string; secondsSinceSale: number | null } | null;
  awaitingCode: boolean;
};

async function findUser(session: OwnerSession, email: string, status?: string): Promise<UserRow | undefined> {
  const res = await session.client.get<{ users: UserRow[] }>(`/api/owner/users?${status ? `status=${status}&` : ""}q=${encodeURIComponent(email)}`);
  expect(res.status).toBe(200);
  return res.body.users.find((u) => u.email === email);
}

/** Card code + sign-up for a new email on `card`; returns the new user's id. */
async function signUp(card: { publicId: string; code: string }, email = uniqueEmail("signup")) {
  const client = new Client();
  expect((await enterCode(client, card.publicId, card.code)).status).toBe(200);
  expect((await client.post("/api/claim/signup", signupBody(email))).status).toBe(200);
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
    expect((await session.client.post("/api/staff/sell", { publicId: "0123456789AB" }, evil)).status).toBe(403);
    expect((await session.client.post("/api/owner/step-up", { code: "123456" }, evil)).status).toBe(403);
    expect((await session.client.post("/api/owner/batches", { name: "x", count: 1 }, { origin: "null" })).status).toBe(403);
    for (const path of ["/api/claim/code", "/api/claim/signup", "/api/scan/verify"]) {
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
  it("batch → print file → sell → scan → card code → sign-up → approve → approval code → first sign-in → bound", async () => {
    const session = await signedInOwner();
    await stepUp(session);

    // Batch of 10, printed once.
    const created = await session.client.post<{ id: string; code: string }>("/api/owner/batches", { name: "Journey batch", count: 10 });
    expect(created.status).toBe(202);
    await waitForBatch(session.client, created.body.id);
    const file = await download(session.client, "POST", `/api/owner/batches/${created.body.id}/print-file`);
    expect(file.status).toBe(200);
    const rows = readPrintFile(file.bytes).rows;
    const cards = rows.map((r) => ({ publicId: r.printedId.replace(/-/g, "").slice(2), code: r.code.replace("-", "") }));
    secrets.push(...cards.map((c) => c.code), ...rows.map((r) => r.code));
    expect((await download(session.client, "POST", `/api/owner/batches/${created.body.id}/print-file`)).status).toBe(410);
    // Printed: the cards go on the shelf.
    expect((await session.client.post(`/api/owner/batches/${created.body.id}/stock`)).status).toBe(200);
    const card = cards[0]!;

    // On the shelf: a scan shows the set-up screen, and the right code is refused until the card is sold.
    expect((await scan(`/q/${card.publicId}`)).location).toBe(`${appUrl()}/setup/${card.publicId}`);
    expect((await enterCode(new Client(), card.publicId, card.code)).status).toBe(400);
    expect((await session.client.post("/api/staff/sell", { publicId: formatId(card.publicId) })).status).toBe(200);

    // The buyer: one wrong code, then the right one and the sign-up.
    const buyer = new Client();
    const wrong = await enterCode(buyer, card.publicId, "ZZZZZZZZ");
    expect(wrong.body).toEqual({ error: "That code doesn't match this card. 4 tries left.", triesLeft: 4 });
    expect((await enterCode(buyer, card.publicId, formatCardCode(card.code))).status).toBe(200);
    const email = uniqueEmail("journey");
    const password = "harbour violet sparrow candle 77";
    secrets.push(email, password);
    expect((await buyer.post("/api/claim/signup", signupBody(email, { businessName: "Journey Sweets" }))).body).toEqual({ ok: true });
    expect((await cardRow(card.publicId)).status).toBe("claim_pending");
    expect((await scan(`/q/${card.publicId}`)).location).toBe(`${appUrl()}/setup/${card.publicId}`);

    // The owner reviews it with its signals.
    const pending = (await findUser(session, email, "pending"))!;
    expect(pending).toMatchObject({
      status: "pending",
      card: { publicId: card.publicId, status: "claim_pending", batch: { code: created.body.code }, soldBy: "Owner", signupsUsed: 1, signupLimit: 3 },
      signup: { cardCodeChecked: true, device: "Other browser on other OS" },
      awaitingCode: false,
    });
    expect(pending.signup!.secondsSinceSale).toBeGreaterThanOrEqual(0);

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

    // No console answer contains a card code or the approval code.
    const texts: string[] = [];
    for (const path of ["/api/owner/users?limit=200", `/api/owner/codes?batch=${created.body.id}&limit=100`, "/api/owner/overview", "/api/owner/audit?limit=200", "/api/owner/batches"]) {
      texts.push(JSON.stringify((await session.client.get(path)).body));
    }
    const all = texts.join("\n");
    for (const c of cards) expect(all).not.toContain(c.code);
    expect(all).not.toContain(approvalCode);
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

  it("reject deletes the sign-up and puts the card back on sale; the 3rd rejection holds the card, so a 4th sign-up is refused", async () => {
    const card = await makeCard("sold");
    secrets.push(card.code);
    const statuses: string[] = [];
    for (let i = 0; i < 3; i++) {
      const signup = await signUp(card);
      const res = await session.client.post<{ card: { status: string } }>(`/api/owner/users/${signup.id}/reject`);
      expect(res.status).toBe(200);
      statuses.push(res.body.card.status);
      expect(await withSystem((tx) => tx.select().from(users).where(eq(users.id, signup.id)))).toHaveLength(0);
      expect(await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, signup.id)))).toHaveLength(0);
    }
    expect(statuses).toEqual(["sold", "sold", "held"]);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "held", signupsUsed: 3, claimId: null });
    const fourth = await enterCode(new Client(), card.publicId, card.code);
    expect(fourth.status).toBe(400);
    expect(fourth.body).toEqual({ error: "This card can't be set up right now. Please contact the shop." });
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `qr:${card.publicId}`)));
    expect(audits.map((a) => a.action)).toContain("card.hold");
  });

  it("cancel approval (step-up): an approved account that never entered its code is deleted and its card goes back on sale", async () => {
    const card = await makeCard("sold");
    secrets.push(card.code);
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
    expect(res.body).toEqual({ ok: true, card: { publicId: card.publicId, status: "sold" } });
    expect(await withSystem((tx) => tx.select().from(users).where(eq(users.id, signup.id)))).toHaveLength(0);
    expect(await withSystem((tx) => tx.select().from(profiles).where(eq(profiles.userId, signup.id)))).toHaveLength(0);
    expect(await withSystem((tx) => tx.select().from(approvalCodes).where(eq(approvalCodes.userId, signup.id)))).toHaveLength(0);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "sold", claimId: null, accountId: null, signupsUsed: 1 });
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `user:${signup.id}`)));
    expect(audits.find((a) => a.action === "user.cancel_approval")?.meta).toEqual({ qr: card.publicId, card: "sold" });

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

  it("hold (fraud): card On hold, user rejected and unable to sign in; release resets the card for its buyer", async () => {
    const card = await makeCard("sold");
    secrets.push(card.code);
    const signup = await signUp(card);
    const held = await session.client.post(`/api/owner/users/${signup.id}/hold`);
    expect(held.body).toEqual({ ok: true, card: { publicId: card.publicId, status: "held" } });
    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, signup.id)));
    expect(user!.status).toBe("rejected");
    expect(await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, signup.id)))).toHaveLength(0);
    const signIn = await new Client().post("/api/auth/sign-in/account", { email: signup.email, password: signupBody(signup.email).password });
    expect(signIn.status).toBe(401);
    expect((await findUser(session, signup.email, "rejected"))?.card?.status).toBe("held");

    expect((await session.client.post(`/api/owner/codes/${card.publicId}/release`)).body).toEqual({ ok: true, card: { publicId: card.publicId, status: "sold" } });
    expect(await cardRow(card.publicId)).toMatchObject({ status: "sold", signupsUsed: 0, codeFailsTotal: 0, codeFailsInRow: 0, lockedUntil: null, claimId: null });
    expect((await session.client.post(`/api/owner/codes/${card.publicId}/release`)).status).toBe(409);
    // The buyer can set the card up again.
    await signUp(card);
    expect((await cardRow(card.publicId)).status).toBe("claim_pending");
  });

  it("deactivate puts an unsold or sold card On hold; release puts it back where it was", async () => {
    const stock = await makeCard("in_stock");
    const sold = await makeCard("sold");
    secrets.push(stock.code, sold.code);
    for (const [card, back] of [[stock, "in_stock"], [sold, "sold"]] as const) {
      const off = await session.client.post(`/api/owner/codes/${card.publicId}/deactivate`);
      expect(off.body).toEqual({ ok: true, card: { publicId: card.publicId, status: "held" } });
      // Nobody can sell it or set it up while it is off.
      expect((await session.client.post("/api/staff/sell", { publicId: card.publicId })).status).not.toBe(200);
      expect((await enterCode(new Client(), card.publicId, card.code)).status).not.toBe(200);
      expect((await session.client.post(`/api/owner/codes/${card.publicId}/deactivate`)).status).toBe(409);
      const on = await session.client.post(`/api/owner/codes/${card.publicId}/release`);
      expect(on.body).toEqual({ ok: true, card: { publicId: card.publicId, status: back } });
    }
    const audits = await withSystem((tx) => tx.select().from(auditLog).where(eq(auditLog.target, `qr:${stock.publicId}`)));
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["card.deactivate", "card.release"]));
    // A card that opens a page is suspended through its account, not here.
    const active = await makeUserAccount("active");
    expect((await session.client.post(`/api/owner/codes/${active.publicId}/deactivate`)).status).toBe(409);
    expect((await cardRow(active.publicId)).status).toBe("active");
  });

  it("the card list separates active cards from the rest and names the set-up and waiting ones", async () => {
    const active = await makeUserAccount("active");
    const card = await makeCard("sold");
    secrets.push(card.code);
    const signup = await signUp(card);
    const list = async (query: string) =>
      (await session.client.get<{ codes: { publicId: string; status: string; title: string | null }[] }>(`/api/owner/codes?${query}`)).body.codes;
    expect(await list(`group=active&q=${active.publicId}`)).toEqual([expect.objectContaining({ publicId: active.publicId, title: active.businessName })]);
    expect(await list(`group=inactive&q=${active.publicId}`)).toEqual([]);
    expect(await list(`group=inactive&q=${card.publicId}`)).toEqual([expect.objectContaining({ status: "claim_pending", title: signupBody(signup.email).businessName })]);
    expect((await session.client.get("/api/owner/codes?group=everything")).status).toBe(400);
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
    const sold = await makeCard("sold");
    secrets.push(spare.code, sold.code);
    const body = { newPublicId: formatId(spare.publicId), reason: "Card cracked at the counter" };

    const fresh = await signedInOwner();
    expect((await fresh.client.post(`/api/owner/codes/${user.publicId}/replace`, body)).status).toBe(403);
    expect((await session.client.post(`/api/owner/codes/${user.publicId}/replace`, { ...body, reason: "no" })).status).toBe(400);
    expect((await session.client.post(`/api/owner/codes/${user.publicId}/replace`, { ...body, newPublicId: sold.publicId })).status).toBe(409);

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

  it("codes list: filters, search and counts, never a card code", async () => {
    const held = await makeCard("held");
    secrets.push(held.code);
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
    expect(JSON.stringify(inBatch.body)).not.toContain(held.code);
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
