import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { closeDb } from "@/server/db";
import { withOwner, withPublic, withSystem } from "@/server/db/context";
import { profiles, qrCodes } from "@/server/db/schema";
import { expectPgError, makeActiveAccount, makeBatch, makeCard, makeOwner, makeProfile, makeUser, rawClient } from "./rows";

/** Plan section 5: a bound QR never changes owner, a retired QR is never reused, QR rows are never deleted. */

afterAll(closeDb);

async function boundCard() {
  const owner = await makeOwner();
  const user = await makeUser();
  const batch = await makeBatch(owner.id);
  const card = await makeCard(batch.id, { status: "approved" });
  await withSystem((tx) => tx.update(qrCodes).set({ accountId: user.id, status: "active" }).where(eq(qrCodes.id, card.id)));
  return { owner, user, batch, card };
}

const cardRow = (id: string) => withSystem(async (tx) => (await tx.select().from(qrCodes).where(eq(qrCodes.id, id)))[0]!);

describe("permanent binding", () => {
  it("account_id is set once; changing it to another account raises", async () => {
    const { card, user } = await boundCard();
    const other = await makeUser();

    await expectPgError(
      withSystem((tx) => tx.update(qrCodes).set({ accountId: other.id }).where(eq(qrCodes.id, card.id))),
      { message: /is permanently bound/ },
    );
    expect((await cardRow(card.id)).accountId).toBe(user.id);
  });

  it("clearing account_id raises, in any app context", async () => {
    const { card, user } = await boundCard();
    for (const run of [withSystem, withOwner]) {
      await expectPgError(
        run((tx) => tx.update(qrCodes).set({ accountId: null, status: "in_stock" }).where(eq(qrCodes.id, card.id))),
        { message: /is permanently bound/ },
      );
    }
    expect((await cardRow(card.id)).accountId).toBe(user.id);
  });

  it("a bound card's other columns can still change (suspend, reactivate)", async () => {
    const { card, user } = await boundCard();
    await withSystem((tx) => tx.update(qrCodes).set({ status: "suspended" }).where(eq(qrCodes.id, card.id)));
    await withSystem((tx) => tx.update(qrCodes).set({ status: "active" }).where(eq(qrCodes.id, card.id)));
    const row = await cardRow(card.id);
    expect(row.status).toBe("active");
    expect(row.accountId).toBe(user.id);
  });

  it("the trigger also stops the schema owner (a hand-written query cannot break the binding)", async () => {
    const { card } = await boundCard();
    const other = await makeUser();
    const client = await rawClient(inject("db").migratorUrl);
    try {
      await expectPgError(client.query("update qr_codes set account_id = $1 where id = $2", [other.id, card.id]), {
        message: /is permanently bound/,
      });
    } finally {
      await client.end();
    }
  });

  it("an active or suspended card must be bound", async () => {
    const owner = await makeOwner();
    const batch = await makeBatch(owner.id);
    await expectPgError(makeCard(batch.id, { status: "active" }), { code: "23514", constraint: "qr_codes_bound_when_active" });
  });

  it("the printed public id never changes", async () => {
    const { card } = await boundCard();
    await expectPgError(
      withSystem((tx) => tx.update(qrCodes).set({ publicId: "000000000000" }).where(eq(qrCodes.id, card.id))),
      { message: /public id cannot change/ },
    );
  });
});

describe("retired cards", () => {
  it("retired → any other status raises", async () => {
    const { card } = await boundCard();
    await withSystem((tx) => tx.update(qrCodes).set({ status: "retired" }).where(eq(qrCodes.id, card.id)));
    for (const status of ["in_stock", "sold", "active", "held"] as const) {
      await expectPgError(
        withSystem((tx) => tx.update(qrCodes).set({ status }).where(eq(qrCodes.id, card.id))),
        { message: /retired QR .* cannot be reused/ },
      );
    }
    expect((await cardRow(card.id)).status).toBe("retired");
  });

  it("an unbound retired card cannot come back either", async () => {
    const owner = await makeOwner();
    const batch = await makeBatch(owner.id);
    const card = await makeCard(batch.id, { status: "retired" });
    await expectPgError(
      withOwner((tx) => tx.update(qrCodes).set({ status: "in_stock" }).where(eq(qrCodes.id, card.id))),
      { message: /cannot be reused/ },
    );
  });
});

describe("QR rows are never deleted", () => {
  it("DELETE FROM qr_codes is denied to dtt_app", async () => {
    const { card } = await boundCard();
    for (const run of [withSystem, withOwner]) {
      await expectPgError(
        run((tx) => tx.delete(qrCodes).where(eq(qrCodes.id, card.id))),
        { code: "42501", message: /permission denied for table qr_codes/ },
      );
    }
    await expectPgError(withSystem((tx) => tx.execute(sql`truncate qr_codes cascade`)), { code: "42501" });
    expect(await cardRow(card.id)).toBeDefined();
  });
});

describe("one QR per page, one page per QR", () => {
  it("a second profile on the same QR fails with profiles_qr_unique", async () => {
    // An approved card is not bound yet (as at approval), so profile_card_guard lets both inserts through.
    const owner = await makeOwner();
    const batch = await makeBatch(owner.id);
    const card = await makeCard(batch.id, { status: "approved" });
    const user = await makeUser();
    await makeProfile(user.id, card.id);
    const other = await makeUser();
    await expectPgError(makeProfile(other.id, card.id), { code: "23505", constraint: "profiles_qr_unique" });
  });

  it("a second profile for the same user fails", async () => {
    const owner = await makeOwner();
    const user = await makeUser();
    const batch = await makeBatch(owner.id);
    const first = await makeCard(batch.id, { status: "active", accountId: user.id });
    const second = await makeCard(batch.id, { status: "active", accountId: user.id });
    await makeProfile(user.id, first.id);
    await expectPgError(makeProfile(user.id, second.id), { code: "23505", constraint: "profiles_user_unique" });
  });
});

describe("several cards per account", () => {
  type Dest = { qr_id: string; user_id: string; profile_id: string; slug: string; published: boolean };
  type State = { status: string; business_name: string | null; slug: string | null; published: boolean };
  type PageRow = { profile_id: string; published: unknown; page_active: boolean };
  const destination = (publicId: string) =>
    withPublic(async (tx) => (await tx.execute<Dest>(sql`select * from public_card_destination(${publicId})`)).rows);
  const state = (publicId: string) => withPublic(async (tx) => (await tx.execute<State>(sql`select * from public_card_state(${publicId})`)).rows);
  const bySlug = (slug: string) => withPublic(async (tx) => (await tx.execute<PageRow>(sql`select * from public_profile_by_slug(${slug})`)).rows);
  const setStatus = (id: string, status: "active" | "suspended") =>
    withSystem((tx) => tx.update(qrCodes).set({ status }).where(eq(qrCodes.id, id)));

  /** A published account with its main card and a second active card. */
  async function twoCards() {
    const account = await makeActiveAccount({ published: "Two cards" });
    const second = await makeCard(account.batch.id, { status: "active", accountId: account.user.id });
    return { ...account, second };
  }

  it("every active card of an account opens the same page and shows the same business", async () => {
    const { card, second, user, profile } = await twoCards();
    for (const c of [card, second]) {
      expect(await destination(c.publicId), c.publicId).toEqual([{ qr_id: c.id, user_id: user.id, profile_id: profile.id, slug: profile.slug, published: true }]);
      expect((await state(c.publicId))[0]).toMatchObject({ status: "active", business_name: "Mehra Sweets", slug: profile.slug, published: true });
    }
    // A suspended card of the account opens nothing and shows no business.
    await setStatus(second.id, "suspended");
    expect(await destination(second.publicId)).toEqual([]);
    expect((await state(second.publicId))[0]).toMatchObject({ status: "suspended", business_name: null, slug: null, published: false });
  });

  it("a page can't point at another account's card", async () => {
    const one = await makeActiveAccount();
    const two = await makeActiveAccount();
    await expectPgError(
      withSystem((tx) => tx.update(profiles).set({ qrId: two.card.id }).where(eq(profiles.id, one.profile.id))),
      { message: /belongs to another account/ },
    );
    const stranger = await makeUser();
    const spare = await makeCard(one.batch.id, { status: "active", accountId: stranger.id });
    await expectPgError(makeProfile(one.user.id, spare.id), { message: /belongs to another account/ });
    // Its own second card is fine.
    const own = await makeCard(one.batch.id, { status: "active", accountId: one.user.id });
    await withSystem((tx) => tx.update(profiles).set({ qrId: own.id }).where(eq(profiles.id, one.profile.id)));
  });

  it("only a suspended card can be marked switched off", async () => {
    const { card } = await makeActiveAccount();
    await expectPgError(
      withSystem((tx) => tx.update(qrCodes).set({ switchedOffAt: new Date() }).where(eq(qrCodes.id, card.id))),
      { code: "23514", constraint: "qr_codes_switched_off_status" },
    );
    await withSystem((tx) => tx.update(qrCodes).set({ status: "suspended", switchedOffAt: new Date() }).where(eq(qrCodes.id, card.id)));
    await expectPgError(
      withSystem((tx) => tx.update(qrCodes).set({ status: "active" }).where(eq(qrCodes.id, card.id))),
      { code: "23514", constraint: "qr_codes_switched_off_status" },
    );
  });

  it("the page stays live while any card of the account is active", async () => {
    const { card, second, profile } = await twoCards();
    await setStatus(card.id, "suspended");
    expect((await bySlug(profile.slug))[0]).toMatchObject({ profile_id: profile.id, page_active: true, published: expect.anything() });
    await setStatus(second.id, "suspended");
    expect((await bySlug(profile.slug))[0]).toMatchObject({ page_active: false, published: null });
    await setStatus(second.id, "active");
    expect((await bySlug(profile.slug))[0]).toMatchObject({ page_active: true });
  });
});
