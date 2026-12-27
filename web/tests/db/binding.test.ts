import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { closeDb } from "@/server/db";
import { withOwner, withSystem } from "@/server/db/context";
import { qrCodes } from "@/server/db/schema";
import { expectPgError, makeBatch, makeCard, makeOwner, makeProfile, makeUser, rawClient } from "./rows";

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
    const { card, user } = await boundCard();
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
