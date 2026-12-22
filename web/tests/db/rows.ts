import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import pg from "pg";
import { CARD_CODE_LENGTH, ID_LENGTH } from "@/lib/codes";
import type { Profile } from "@/lib/types";
import { withSystem } from "@/server/db/context";
import { batches, profiles, qrCodes, users } from "@/server/db/schema";
import { hmac, randomCrockford } from "@/server/crypto";

/** Small row builders for the db tests. They insert as dtt_app in the `system` context, like the app. */

const tag = () => randomBytes(4).toString("hex");

type NewUser = typeof users.$inferInsert;
type NewCard = typeof qrCodes.$inferInsert;
type NewProfile = typeof profiles.$inferInsert;

export async function makeUser(values: Partial<NewUser> = {}) {
  const [row] = await withSystem((tx) =>
    tx
      .insert(users)
      .values({ name: "Test User", email: `user-${tag()}@example.test`, role: "user", status: "approved", ...values })
      .returning(),
  );
  return row!;
}

export const makeOwner = () => makeUser({ name: "Owner", role: "owner", twoFactorEnabled: true, emailVerified: true });

export async function makeBatch(createdBy: string) {
  const [row] = await withSystem((tx) => tx.insert(batches).values({ name: `Batch ${tag()}`, size: 10, createdBy }).returning());
  return row!;
}

export async function makeCard(batchId: string, values: Partial<NewCard> = {}) {
  const publicId = values.publicId ?? randomCrockford(ID_LENGTH);
  const [row] = await withSystem((tx) =>
    tx
      .insert(qrCodes)
      .values({ publicId, batchId, status: "in_stock", cardCodeHmac: hmac("pepper", publicId, randomCrockford(CARD_CODE_LENGTH)), ...values })
      .returning(),
  );
  return row!;
}

/** A minimal page object; only the fields the tests read matter. */
export function page(name: string, slug: string): Profile {
  return { name, slug, kind: "business" } as Profile;
}

export async function makeProfile(userId: string, qrId: string, values: Partial<NewProfile> = {}) {
  const slug = values.slug ?? `page-${tag()}`;
  const [row] = await withSystem((tx) => tx.insert(profiles).values({ userId, qrId, slug, kind: "business", ...values }).returning());
  return row!;
}

/** An owner, a user and that user's active card with a page (draft + published). */
export async function makeActiveAccount(opts: { draft?: string; published?: string | null } = {}) {
  const owner = await makeOwner();
  const user = await makeUser({ businessName: "Mehra Sweets", activatedAt: new Date(), emailVerified: true });
  const batch = await makeBatch(owner.id);
  const card = await makeCard(batch.id, { status: "active", accountId: user.id, soldAt: new Date(), soldBy: owner.id });
  const slug = `page-${tag()}`;
  const profile = await makeProfile(user.id, card.id, {
    slug,
    draft: page(opts.draft ?? "Draft name", slug),
    draftUpdatedAt: new Date(),
    ...(opts.published === null
      ? {}
      : { published: page(opts.published ?? "Live name", slug), publishedAt: new Date(), publishedVersion: 1 }),
  });
  return { owner, user, batch, card, profile };
}

/** Postgres error behind a Drizzle error (Drizzle wraps driver errors in `cause`). */
export function pgError(error: unknown): { code?: string; message: string; constraint?: string } {
  let current = error as { cause?: unknown; code?: unknown };
  while (current && typeof current.code !== "string" && current.cause) current = current.cause as typeof current;
  return current as { code?: string; message: string; constraint?: string };
}

/** Asserts the promise fails with this Postgres error code and/or message. */
export async function expectPgError(promise: Promise<unknown>, expected: { code?: string; message?: RegExp; constraint?: string }) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, "expected the statement to fail").toBeDefined();
  const pgErr = pgError(error);
  if (expected.code) expect(pgErr.code).toBe(expected.code);
  if (expected.message) expect(pgErr.message).toMatch(expected.message);
  if (expected.constraint) expect(pgErr.constraint).toBe(expected.constraint);
}

/** A direct client with no app context (no transaction, no set_config). */
export async function rawClient(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}
