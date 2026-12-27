import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatId } from "@/lib/codes";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { accounts, claims, users } from "@/server/db/schema";
import { cardRow, makeCard, sendSignup, signupBody, TURNSTILE } from "../support/cards";
import { makeOwnerAccount, makeUserAccount, uniqueEmail, type FixtureOwner } from "../support/fixtures";
import { Client, freshIp } from "../support/http";
import { expectNoLeaks } from "../support/leaks";
import { mailFor, waitForMail } from "../support/mailbox";
import { BREACHED_PASSWORDS } from "../support/stub-server";

afterAll(async () => {
  await stopBoss();
});

const secrets: string[] = [];
let owner: FixtureOwner;

beforeAll(async () => {
  owner = await makeOwnerAccount();
});

const NOT_SETTABLE = { error: "This card can't be set up right now. Please contact the shop." };

describe("claim: sign-up from a card in stock (plan section 4 step 3; FEAT-0: no card code)", () => {
  it("the card-code endpoint is gone", async () => {
    const card = await makeCard("in_stock");
    expect((await new Client().post("/api/claim/code", { publicId: card.publicId, code: "ABCD1234", ...TURNSTILE })).status).toBe(404);
  });

  it("only a card in stock takes a request; every other card and an unknown id get the same answer", async () => {
    for (const status of ["generated", "claim_pending", "approved", "active", "held", "suspended", "retired"] as const) {
      const card = await makeCard(status, status === "active" || status === "suspended" ? { accountId: (await makeUserAccount("active")).id } : {});
      const res = await sendSignup(new Client(), card.publicId, uniqueEmail(status));
      expect(res.status, status).toBe(409);
      expect(res.body, status).toEqual(NOT_SETTABLE);
    }
    expect((await sendSignup(new Client(), "0000ZZZZ0000", uniqueEmail())).body).toEqual(NOT_SETTABLE);
    expect((await sendSignup(new Client(), "nope", uniqueEmail())).body).toEqual(NOT_SETTABLE);
  });

  it("needs Turnstile and refuses unknown fields", async () => {
    const card = await makeCard("in_stock");
    const noToken = await sendSignup(new Client(), card.publicId, uniqueEmail(), { turnstileToken: "" });
    expect(noToken.status).toBe(400);
    expect(noToken.body).toMatchObject({ code: "turnstile_required" });
    expect((await sendSignup(new Client(), card.publicId, uniqueEmail(), { turnstileToken: "fail-1" })).body).toMatchObject({ code: "turnstile_required" });
    expect((await sendSignup(new Client(), card.publicId, uniqueEmail(), { code: "ABCD1234" })).body).toEqual({ error: "Invalid request." });
    expect((await cardRow(card.publicId)).status).toBe("in_stock");
  });

  it("field and password rules use the screen's messages; the phone number is required", async () => {
    const card = await makeCard("in_stock");
    const client = new Client();
    const email = uniqueEmail("rules");
    const cases: [Record<string, unknown>, string][] = [
      [{ email: "not-an-email" }, "Enter a valid email address."],
      [{ ownerName: "R" }, "Add your name."],
      [{ businessName: "X" }, "Check the business name, or leave it empty."],
      [{ phone: "" }, "Enter your 10-digit mobile number."],
      [{ phone: "12345" }, "Enter your 10-digit mobile number."],
      [{ phone: "+44 7911 123456" }, "Enter your 10-digit mobile number."],
      [{ password: "fourteen chars" }, "Use at least 15 characters. A few words with spaces is easy to remember."],
      [{ password: BREACHED_PASSWORDS[0] }, "This password has appeared in a data breach. Choose a different one."],
      [{ password: `${email.split("@")[0]} rakesh mehra sweets` }, "Don't build the password from your email, name or business name."],
    ];
    for (const [extra, message] of cases) {
      client.ip = freshIp(); // stay under the 5-per-hour network limit
      const res = await sendSignup(client, card.publicId, email, extra);
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(res.body.error).toBe(message);
    }
    // A missing phone field is refused as a bad request.
    client.ip = freshIp();
    const noPhone: Record<string, unknown> = { publicId: card.publicId, ...signupBody(email) };
    delete noPhone.phone;
    expect((await client.post("/api/claim/signup", noPhone)).status).toBe(400);
    expect((await cardRow(card.publicId)).status).toBe("in_stock");
    client.ip = freshIp();
    expect((await sendSignup(client, formatId(card.publicId).toLowerCase(), email)).status).toBe(200);
    expect((await cardRow(card.publicId)).status).toBe("claim_pending");
  });

  it("new email: pending user with an Argon2id credential and the phone number, claim, card reserved, owner emailed", async () => {
    const card = await makeCard("in_stock");
    const email = uniqueEmail("new");
    const started = Date.now();
    const res = await sendSignup(new Client(), card.publicId, email.toUpperCase(), { phone: "98765-43210" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.ms).toBeGreaterThanOrEqual(1150);
    expect(res.headers.get("set-cookie")).toBeNull();

    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.email, email)));
    expect(user).toMatchObject({ role: "user", status: "pending", emailVerified: false, phone: "+919876543210", name: "Rakesh Mehra", businessName: "Mehra Sweets" });
    const [credential] = await withSystem((tx) => tx.select().from(accounts).where(eq(accounts.userId, user!.id)));
    expect(credential!.password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    const row = await cardRow(card.publicId);
    expect(row).toMatchObject({ status: "claim_pending", signupsUsed: 1 });
    const [claim] = await withSystem((tx) => tx.select().from(claims).where(eq(claims.id, row.claimId!)));
    expect(claim).toMatchObject({ userId: user!.id, status: "pending", phone: "+919876543210", business: "Mehra Sweets" });
    expect(claim!.ipHash).toHaveLength(32);
    await waitForMail(owner.email, "owner_new_signup", { after: started, timeoutMs: 60_000 });
    secrets.push(signupBody(email).password, email);
  });

  it("a personal page: the business name may be empty, and the person's name is used", async () => {
    const card = await makeCard("in_stock");
    const email = uniqueEmail("personal");
    expect((await sendSignup(new Client(), card.publicId, email, { businessName: "" })).status).toBe(200);
    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.email, email)));
    expect(user).toMatchObject({ businessName: null, name: "Rakesh Mehra" });
    const [claim] = await withSystem((tx) => tx.select().from(claims).where(eq(claims.userId, user!.id)));
    expect(claim!.business).toBeNull();
    const card2 = await makeCard("in_stock");
    expect((await sendSignup(new Client(), card2.publicId, uniqueEmail("personal"), { businessName: null })).status).toBe(200);
  });

  it("a legacy sold card works like one in stock", async () => {
    const card = await makeCard("sold");
    expect((await sendSignup(new Client(), card.publicId, uniqueEmail("legacy"))).status).toBe(200);
    expect((await cardRow(card.publicId)).status).toBe("claim_pending");
  });

  it("an email that already has an account gets the same answer; the card stays in stock; that address is told", async () => {
    const existing = await makeUserAccount("active");
    const a = await makeCard("in_stock");
    const b = await makeCard("in_stock");
    const started = Date.now();
    const [known, fresh] = await Promise.all([sendSignup(new Client(), a.publicId, existing.email), sendSignup(new Client(), b.publicId, uniqueEmail("fresh"))]);
    expect(known.status).toBe(fresh.status);
    expect(known.body).toEqual(fresh.body);
    expect(known.headers.get("set-cookie")).toBe(fresh.headers.get("set-cookie"));
    expect(known.ms).toBeGreaterThanOrEqual(1150);
    expect(fresh.ms).toBeGreaterThanOrEqual(1150);

    expect(await cardRow(a.publicId)).toMatchObject({ status: "in_stock", signupsUsed: 1, claimId: null });
    expect((await cardRow(b.publicId)).status).toBe("claim_pending");
    const [user] = await withSystem((tx) => tx.select().from(users).where(eq(users.id, existing.id)));
    expect(user).toMatchObject({ status: "approved", name: existing.name });
    await waitForMail(existing.email, "email_in_use", { after: started, timeoutMs: 60_000 });
    secrets.push(existing.email, existing.password);
  });

  it("two parallel sign-ups on one card: exactly one gets in; then the card takes no more until the owner decides", async () => {
    const card = await makeCard("in_stock");
    const results = await Promise.all([sendSignup(new Client(), card.publicId, uniqueEmail("race-a")), sendSignup(new Client(), card.publicId, uniqueEmail("race-b"))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body).toEqual(NOT_SETTABLE);
    const rows = await withSystem((tx) => tx.select().from(claims).where(eq(claims.qrId, card.id)));
    expect(rows).toHaveLength(1);
    expect(await cardRow(card.publicId)).toMatchObject({ status: "claim_pending", signupsUsed: 1, claimId: rows[0]!.id });
    expect((await sendSignup(new Client(), card.publicId, uniqueEmail("third"))).body).toEqual(NOT_SETTABLE);
  });

  it("a card that used its 3 sign-ups goes On hold at the next request, and the owner is emailed", async () => {
    const card = await makeCard("in_stock", { signupsUsed: 3 });
    const started = Date.now();
    const res = await sendSignup(new Client(), card.publicId, uniqueEmail("limit"));
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "This card has reached its sign-up limit. Please contact the shop.", held: true });
    expect((await cardRow(card.publicId)).status).toBe("held");
    const mail = await waitForMail(owner.email, "owner_card_held", { after: started, timeoutMs: 60_000 });
    expect(mail.text).toContain(formatId(card.publicId));
  });

  it("the same email more than 3 times a day: the same answer, nothing recorded", async () => {
    const existing = await makeUserAccount("active");
    const cards = [];
    for (let i = 0; i < 4; i++) {
      const card = await makeCard("in_stock");
      expect((await sendSignup(new Client(), card.publicId, existing.email)).status).toBe(200);
      cards.push(card);
    }
    const used = await Promise.all(cards.map((c) => cardRow(c.publicId).then((r) => r.signupsUsed)));
    expect(used).toEqual([1, 1, 1, 0]);
    const notices = mailFor(existing.email, "email_in_use");
    expect(notices.length).toBeLessThanOrEqual(3);
  });

  it("5 sign-ups per network per hour, then 429", async () => {
    const client = new Client();
    for (let i = 0; i < 5; i++) expect((await sendSignup(client, "0000ZZZZ0000", uniqueEmail())).status).toBe(409);
    const card = await makeCard("in_stock");
    const res = await sendSignup(client, card.publicId, uniqueEmail());
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await cardRow(card.publicId)).status).toBe("in_stock");
  });

  it("nothing secret reached the logs or job rows", async () => {
    await expectNoLeaks(secrets);
  });
});
