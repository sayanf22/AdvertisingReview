import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatCardCode, formatId } from "@/lib/codes";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { accounts, claims, claimTickets, qrCodes, users } from "@/server/db/schema";
import { cardRow, enterCode, makeCard, signupBody, TURNSTILE } from "../support/cards";
import { makeOwnerAccount, makeUserAccount, uniqueEmail, type FixtureOwner } from "../support/fixtures";
import { Client, freshIp } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { mailFor, waitForMail } from "../support/mailbox";
import { BREACHED_PASSWORDS } from "../support/stub-server";

afterAll(async () => {
  await stopBoss();
});

const CLAIM_COOKIE = "dtt_claim";
const secrets: string[] = [];
let owner: FixtureOwner;

beforeAll(async () => {
  owner = await makeOwnerAccount();
});

/** A sold card and a client holding a fresh claim ticket for it. */
async function ticketFor(card?: Awaited<ReturnType<typeof makeCard>>) {
  const c = card ?? (await makeCard("sold"));
  secrets.push(c.code);
  const client = new Client();
  const res = await enterCode(client, c.publicId, formatCardCode(c.code).toLowerCase());
  expect(res.status).toBe(200);
  return { card: c, client };
}

describe("claim: card code (plan section 4 step 2)", () => {
  it("an unsold card refuses even its right code; so does an unknown or malformed id", async () => {
    for (const status of ["in_stock", "generated", "claim_pending", "held", "retired"] as const) {
      const card = await makeCard(status);
      secrets.push(card.code);
      const client = new Client();
      const res = await enterCode(client, card.publicId, card.code);
      expect(res.status, status).toBe(400);
      expect(res.body).toEqual({ error: "This card can't be set up right now. Please contact the shop." });
      expect(client.cookies.has(CLAIM_COOKIE)).toBe(false);
    }
    expect((await enterCode(new Client(), "0000ZZZZ0000", "ABCD1234")).body).toEqual({ error: "This card can't be set up right now. Please contact the shop." });
    expect((await enterCode(new Client(), "nope", "ABCD1234")).status).toBe(400);
  });

  it("needs Turnstile and refuses unknown fields", async () => {
    const card = await makeCard("sold");
    secrets.push(card.code);
    const noToken = await new Client().post("/api/claim/code", { publicId: card.publicId, code: card.code, turnstileToken: "" });
    expect(noToken.status).toBe(400);
    expect(noToken.body).toMatchObject({ code: "turnstile_required" });
    expect((await new Client().post("/api/claim/code", { publicId: card.publicId, code: card.code, turnstileToken: "fail-1" })).body).toMatchObject({
      code: "turnstile_required",
    });
    expect((await new Client().post("/api/claim/code", { publicId: card.publicId, code: card.code, ...TURNSTILE, extra: true })).body).toEqual({
      error: "Invalid request.",
    });
  });

  it("the right code gives a 30-minute HttpOnly, SameSite=Strict ticket (printed form, lowercase ok)", async () => {
    const card = await makeCard("sold");
    secrets.push(card.code);
    const client = new Client();
    const res = await enterCode(client, formatId(card.publicId), formatCardCode(card.code).toLowerCase().replace("-", " - "));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${CLAIM_COOKIE}=`))!;
    expect(cookie).toMatch(/^dtt_claim=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=1800; SameSite=Strict; HttpOnly$/);
    const tickets = await withSystem((tx) => tx.select().from(claimTickets).where(eq(claimTickets.qrId, card.id)));
    expect(tickets).toHaveLength(1);
    // Only the hash is stored.
    expect(tickets[0]!.tokenHash.toString("base64url")).not.toBe(client.cookies.get(CLAIM_COOKIE));
  });

  it("brute force: 5 wrong → locked 30 min, 10 wrong in total → On hold + owner email; the answer never says how close", async () => {
    const card = await makeCard("sold");
    secrets.push(card.code);
    const wrong = card.code.startsWith("0") ? `1${card.code.slice(1)}` : `0${card.code.slice(1)}`;
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await enterCode(new Client(), card.publicId, wrong));
    expect(answers.slice(0, 4).map((a) => a.body)).toEqual([4, 3, 2, 1].map((n) => ({ error: `That code doesn't match this card. ${n} tries left.`, triesLeft: n })));
    expect(answers[4]!.body).toEqual({ error: "Too many wrong codes. This card is locked for a while.", triesLeft: 0, lockedFor: 1800 });

    // Locked: even the right code is refused, and nothing is counted.
    const locked = await enterCode(new Client(), card.publicId, card.code);
    expect(locked.body).toMatchObject({ error: "Too many wrong codes. This card is locked for a while.", triesLeft: 0 });
    expect((await cardRow(card.publicId)).codeFailsTotal).toBe(5);

    // The lock runs out: a fresh run of 5, but the 10th wrong code in total puts the card On hold.
    const started = Date.now();
    await withSystem((tx) => tx.update(qrCodes).set({ lockedUntil: sql`now() - interval '1 second'` }).where(eq(qrCodes.id, card.id)));
    for (let i = 0; i < 4; i++) {
      expect((await enterCode(new Client(), card.publicId, "ZZZZZZZZ")).body).toEqual({
        error: `That code doesn't match this card. ${4 - i} tries left.`,
        triesLeft: 4 - i,
      });
    }
    const tenth = await enterCode(new Client(), card.publicId, "ZZZZZZZZ");
    expect(tenth.body).toEqual({ error: "Too many wrong codes. This card is on hold. Please contact the shop.", triesLeft: 0, held: true });
    expect((await cardRow(card.publicId)).status).toBe("held");
    const mail = await waitForMail(owner.email, "owner_card_held", { after: started, timeoutMs: 60_000 });
    expect(mail.text).toContain(formatId(card.publicId));
    expect((await enterCode(new Client(), card.publicId, card.code)).body).toEqual({ error: "This card can't be set up right now. Please contact the shop." });
  });

  it("10 code attempts per network per hour, then 429 with Retry-After", async () => {
    const client = new Client();
    for (let i = 0; i < 10; i++) {
      const card = await makeCard("sold");
      expect((await enterCode(client, card.publicId, "ZZZZZZZZ")).status).toBe(400);
    }
    const card = await makeCard("sold");
    secrets.push(card.code);
    const res = await enterCode(client, card.publicId, card.code);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(client.cookies.has(CLAIM_COOKIE)).toBe(false);
  });

  it("a card that used its 3 sign-ups goes On hold at the next code", async () => {
    const card = await makeCard("sold", { signupsUsed: 3 });
    secrets.push(card.code);
    const res = await enterCode(new Client(), card.publicId, card.code);
    expect(res.body).toEqual({ error: "This card has reached its sign-up limit. Please contact the shop.", triesLeft: 0, held: true });
    expect((await cardRow(card.publicId)).status).toBe("held");
  });
});

describe("claim: sign-up (plan section 4 step 3)", () => {
  it("refused without a ticket, with an expired ticket, and with a used one", async () => {
    const none = await new Client().post("/api/claim/signup", signupBody(uniqueEmail()));
    expect(none.status).toBe(401);
    expect(none.body).toEqual({ error: "This card can't be set up right now. Start again from the card.", restart: true });

    const { card, client } = await ticketFor();
    await withSystem((tx) => tx.update(claimTickets).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(claimTickets.qrId, card.id)));
    const expired = await client.post("/api/claim/signup", signupBody(uniqueEmail()));
    expect(expired.status).toBe(401);
    expect((await cardRow(card.publicId)).status).toBe("sold");

    const fresh = await ticketFor();
    const email = uniqueEmail("signup");
    const cookie = fresh.client.cookies.get(CLAIM_COOKIE)!;
    expect((await fresh.client.post("/api/claim/signup", signupBody(email))).status).toBe(200);
    const replay = new Client();
    replay.cookies.set(CLAIM_COOKIE, cookie);
    expect((await replay.post("/api/claim/signup", signupBody(uniqueEmail()))).status).toBe(401);
  });

  it("field and password rules use the screen's messages; the ticket survives a refused form", async () => {
    const { card, client } = await ticketFor();
    const email = uniqueEmail("rules");
    const cases: [Record<string, unknown>, string][] = [
      [{ email: "not-an-email" }, "Enter a valid email address."],
      [{ ownerName: "R" }, "Add your name and business name."],
      [{ businessName: " " }, "Add your name and business name."],
      [{ phone: "12345" }, "Check the phone number."],
      [{ password: "fourteen chars" }, "Use at least 15 characters. A few words with spaces is easy to remember."],
      [{ password: BREACHED_PASSWORDS[0] }, "This password has appeared in a data breach. Choose a different one."],
      [{ password: `${email.split("@")[0]} rakesh mehra sweets` }, "Don't build the password from your email, name or business name."],
    ];
    for (const [extra, message] of cases) {
      client.ip = freshIp(); // stay under the 5-per-hour network limit
      const res = await client.post<{ error: string }>("/api/claim/signup", signupBody(email, extra));
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(res.body.error).toBe(message);
    }
    expect((await cardRow(card.publicId)).status).toBe("sold");
    client.ip = freshIp();
    expect((await client.post("/api/claim/signup", signupBody(email))).status).toBe(200);
  });

  it("new email: pending user with an Argon2id credential, claim, card reserved, owner emailed", async () => {
    const { card, client } = await ticketFor();
    const email = uniqueEmail("new");
    const started = Date.now();
    const res = await client.post("/api/claim/signup", signupBody(email.toUpperCase(), { phone: "98765-43210" }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.ms).toBeGreaterThanOrEqual(1150);
    expect(client.cookies.has(CLAIM_COOKIE)).toBe(false);

    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.email, email)));
    expect(user).toMatchObject({ role: "user", status: "pending", emailVerified: false, phone: "+919876543210", name: "Rakesh Mehra", businessName: "Mehra Sweets" });
    const [credential] = await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, user!.id)));
    expect(credential!.password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    const row = await cardRow(card.publicId);
    expect(row).toMatchObject({ status: "claim_pending", signupsUsed: 1 });
    const [claim] = await withSystem((tx) => tx.select().from(claims).where(eq(claims.id, row.claimId!)));
    expect(claim).toMatchObject({ userId: user!.id, status: "pending", phone: "+919876543210" });
    expect(claim!.ipHash).toHaveLength(32);
    await waitForMail(owner.email, "owner_new_signup", { after: started, timeoutMs: 60_000 });
    secrets.push(signupBody(email).password, email);
  });

  it("an email that already has an account gets the same answer; the card stays Sold; that address is told", async () => {
    const existing = await makeUserAccount("active");
    const a = await ticketFor();
    const b = await ticketFor();
    const started = Date.now();
    const [known, fresh] = await Promise.all([
      a.client.post("/api/claim/signup", signupBody(existing.email)),
      b.client.post("/api/claim/signup", signupBody(uniqueEmail("fresh"))),
    ]);
    expect(known.status).toBe(fresh.status);
    expect(known.body).toEqual(fresh.body);
    expect(known.headers.get("set-cookie")).toBe(fresh.headers.get("set-cookie"));
    expect(known.ms).toBeGreaterThanOrEqual(1150);
    expect(fresh.ms).toBeGreaterThanOrEqual(1150);

    expect(await cardRow(a.card.publicId)).toMatchObject({ status: "sold", signupsUsed: 1, claimId: null });
    expect((await cardRow(b.card.publicId)).status).toBe("claim_pending");
    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, existing.id)));
    expect(user).toMatchObject({ status: "approved", name: existing.name });
    await waitForMail(existing.email, "email_in_use", { after: started, timeoutMs: 60_000 });
    // The ticket was spent in both cases.
    expect((await a.client.post("/api/claim/signup", signupBody(existing.email))).status).toBe(401);
    secrets.push(existing.email, existing.password);
  });

  it("two parallel sign-ups on one card: exactly one gets in", async () => {
    const card = await makeCard("sold");
    secrets.push(card.code);
    const one = new Client();
    const two = new Client();
    expect((await enterCode(one, card.publicId, card.code)).status).toBe(200);
    expect((await enterCode(two, card.publicId, card.code)).status).toBe(200);
    const results = await Promise.all([
      one.post("/api/claim/signup", signupBody(uniqueEmail("race-a"))),
      two.post("/api/claim/signup", signupBody(uniqueEmail("race-b"))),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body).toEqual({ error: "This card can't be set up right now. Start again from the card.", restart: true });
    const rows = await withSystem((tx) => tx.select().from(claims).where(eq(claims.qrId, card.id)));
    expect(rows).toHaveLength(1);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "claim_pending", signupsUsed: 1, claimId: rows[0]!.id });
  });

  it("the same email more than 3 times a day: the same answer, nothing recorded", async () => {
    const existing = await makeUserAccount("active");
    const cards = [];
    for (let i = 0; i < 4; i++) {
      const t = await ticketFor();
      expect((await t.client.post("/api/claim/signup", signupBody(existing.email))).status).toBe(200);
      cards.push(t.card);
    }
    const used = await Promise.all(cards.map((c) => cardRow(c.publicId).then((r) => r.signupsUsed)));
    expect(used).toEqual([1, 1, 1, 0]);
    const notices = mailFor(existing.email, "email_in_use");
    expect(notices.length).toBeLessThanOrEqual(3);
  });

  it("5 sign-ups per network per hour, then 429", async () => {
    const client = new Client();
    for (let i = 0; i < 5; i++) expect((await client.post("/api/claim/signup", signupBody(uniqueEmail()))).status).toBe(401);
    const res = await client.post("/api/claim/signup", signupBody(uniqueEmail()));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks(secrets);
  });
});
