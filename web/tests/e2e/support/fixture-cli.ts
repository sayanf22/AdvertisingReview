import { eq } from "drizzle-orm";
import { formatId, ID_LENGTH } from "@/lib/codes";
import { starterProfile } from "@/lib/profiles";
import { randomCrockford } from "@/server/crypto";
import { closeDb } from "@/server/db";
import { withSystem } from "@/server/db/context";
import { batches, profiles, qrCodes, users } from "@/server/db/schema";
import { makeOwnerAccount, makeUserAccount, type AccountState } from "../../support/fixtures";

/**
 * Database fixtures for the browser tests, run with `node --import tsx` in the stack's environment
 * (tests/e2e/support/helpers.ts `fixture()`): prints one JSON line.
 *
 *   owner                 an owner with password + TOTP (Better Auth storage format)
 *   user <state>          a card user: pending | approved | active | suspended
 *   page-user <phone>     an active user with that phone on the account and the profile row the
 *                         owner's approval creates (slug, no page type yet), ready for onboarding
 *   shop <stock>          an active business with a published page, and a batch with <stock> cards
 *                         In stock plus one not in stock yet
 */
async function main() {
  const [command, arg] = process.argv.slice(2);
  let out: unknown;
  if (command === "owner") out = await makeOwnerAccount();
  else if (command === "user") out = await makeUserAccount((arg ?? "active") as AccountState);
  else if (command === "page-user") {
    const user = await makeUserAccount("active", { phone: arg });
    const slug = `car-${randomCrockford(6).toLowerCase()}`;
    await withSystem((tx) => tx.insert(profiles).values({ userId: user.id, qrId: user.cardId, slug }));
    out = { ...user, slug };
  } else if (command === "shop") out = await shop(Number(arg ?? 2));
  else throw new Error(`unknown fixture: ${command}`);
  process.stdout.write(`\n${JSON.stringify(out)}\n`);
  await closeDb();
}

/**
 * An active business with a published page, plus a new batch with `stock` cards In stock and one card
 * not in stock yet (generated).
 */
async function shop(stock: number) {
  const user = await makeUserAccount("active");
  const slug = `shop-${randomCrockford(6).toLowerCase()}`;
  const page = { ...starterProfile("business", user.businessName), slug };
  const batch = await withSystem(async (tx) => {
    await tx.update(users).set({ kind: "business" }).where(eq(users.id, user.id));
    await tx.insert(profiles).values({
      userId: user.id,
      qrId: user.cardId,
      slug,
      kind: "business",
      draft: page,
      draftUpdatedAt: new Date(),
      published: page,
      publishedAt: new Date(),
      publishedVersion: 1,
    });
    const [creator] = await tx
      .insert(users)
      .values({ name: "Batch fixture owner", email: `batch-fixture-${randomCrockford(8).toLowerCase()}@example.test`, role: "owner", status: "suspended" })
      .returning({ id: users.id });
    const [row] = await tx.insert(batches).values({ name: `Shelf ${slug}`, size: stock + 1, createdBy: creator!.id, status: "ready" }).returning();
    const cards = [...Array.from({ length: stock }, () => "in_stock" as const), "generated" as const].map((status) => ({
      publicId: randomCrockford(ID_LENGTH),
      batchId: row!.id,
      status,
    }));
    await tx.insert(qrCodes).values(cards);
    return { id: row!.id, cards };
  });
  const card = (publicId: string) => ({ publicId, printedId: formatId(publicId) });
  return {
    ...user,
    printedId: formatId(user.publicId),
    slug,
    batchId: batch.id,
    stock: batch.cards.filter((c) => c.status === "in_stock").map((c) => card(c.publicId)),
    notInStock: card(batch.cards.find((c) => c.status === "generated")!.publicId),
  };
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
