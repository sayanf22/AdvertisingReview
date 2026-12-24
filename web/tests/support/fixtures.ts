import { randomBytes } from "node:crypto";
import { createOTP } from "@better-auth/utils/otp";
import { generateRandomString, symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { CARD_CODE_LENGTH, ID_LENGTH } from "@/lib/codes";
import { hashPassword } from "@/server/auth/argon2";
import { config } from "@/server/config";
import { hmac, randomCrockford, randomDigits } from "@/server/crypto";
import { withSystem } from "@/server/db/context";
import { accounts, approvalCodes, batches, claims, qrCodes, twoFactors, users } from "@/server/db/schema";

/**
 * Rows for the API tests, inserted as dtt_app in the `system` context (like the app itself).
 * Passwords are real Argon2id hashes; approval codes are HMACs with the stack's CARD_PEPPER; owner
 * TOTP secrets are encrypted with the stack's BETTER_AUTH_SECRET exactly like Better Auth does.
 */

/** Passes the password rules and is not "breached" in the stub. */
export const PASSWORD = "river candle meadow lantern 42";

export const uniqueEmail = (tag = "user") => `${tag}-${randomBytes(5).toString("hex")}@example.test`;

let fixtureOwnerId: string | undefined;

/** A plain owner row used as creator of fixture batches (no credentials). */
async function fixtureOwner() {
  if (fixtureOwnerId) return fixtureOwnerId;
  const [row] = await withSystem((tx) =>
    tx
      .insert(users)
      .values({ name: "Fixture owner", email: uniqueEmail("fixture-owner"), role: "owner", status: "approved", emailVerified: true, twoFactorEnabled: true })
      .returning({ id: users.id }),
  );
  fixtureOwnerId = row!.id;
  return fixtureOwnerId;
}

async function makeCard(status: (typeof qrCodes.$inferInsert)["status"], accountId?: string) {
  const ownerId = await fixtureOwner();
  const publicId = randomCrockford(ID_LENGTH);
  const card = await withSystem(async (tx) => {
    const [batch] = await tx.insert(batches).values({ name: `Fixture ${publicId.slice(0, 4)}`, size: 1, createdBy: ownerId, status: "ready" }).returning();
    const [row] = await tx
      .insert(qrCodes)
      .values({
        publicId,
        batchId: batch!.id,
        status,
        cardCodeHmac: hmac("pepper", publicId, randomCrockford(CARD_CODE_LENGTH)),
        soldAt: new Date(),
        soldBy: ownerId,
        accountId: accountId ?? null,
      })
      .returning();
    return row!;
  });
  return card;
}

export type AccountState = "pending" | "approved" | "active" | "suspended";

export type FixtureUser = {
  id: string;
  email: string;
  password: string;
  name: string;
  businessName: string;
  cardId: string;
  publicId: string;
  /** Plain approval code (approved accounts only). */
  approvalCode?: string;
};

/**
 * A user in one of the card-flow states, with an Argon2id credential and the matching card and claim:
 * pending (sign-up waiting), approved (code emailed, not activated), active (card bound), suspended.
 */
export async function makeUserAccount(
  state: AccountState,
  opts: { email?: string; password?: string; codeExpiresAt?: Date; codeTries?: number; approvalCode?: string; phone?: string } = {},
): Promise<FixtureUser> {
  const email = (opts.email ?? uniqueEmail(state)).toLowerCase();
  const password = opts.password ?? PASSWORD;
  const name = "Rakesh Mehra";
  const businessName = "Mehra Sweets";
  const activated = state === "active" || state === "suspended";
  const passwordHash = await hashPassword(password);

  const [user] = await withSystem((tx) =>
    tx
      .insert(users)
      .values({
        name,
        email,
        businessName,
        phone: opts.phone ?? null,
        role: "user",
        status: state === "pending" ? "pending" : state === "suspended" ? "suspended" : "approved",
        emailVerified: activated,
        approvedAt: state === "pending" ? null : new Date(),
        activatedAt: activated ? new Date() : null,
      })
      .returning({ id: users.id }),
  );
  const userId = user!.id;
  await withSystem((tx) => tx.insert(accounts).values({ accountId: userId, providerId: "credential", userId, password: passwordHash }));

  const cardStatus = state === "pending" ? "claim_pending" : state === "approved" ? "approved" : state === "active" ? "active" : "suspended";
  const card = await makeCard(cardStatus, activated ? userId : undefined);
  const claimStatus = state === "pending" ? "pending" : state === "approved" ? "approved" : "activated";
  await withSystem(async (tx) => {
    const [claim] = await tx.insert(claims).values({ qrId: card.id, userId, email, name, business: businessName, status: claimStatus }).returning();
    await tx.update(qrCodes).set({ claimId: claim!.id }).where(eq(qrCodes.id, card.id));
  });

  let approvalCode: string | undefined;
  if (state === "approved") {
    approvalCode = opts.approvalCode ?? randomDigits(6);
    await withSystem((tx) =>
      tx.insert(approvalCodes).values({
        userId,
        codeHmac: hmac("pepper", userId, approvalCode!),
        expiresAt: opts.codeExpiresAt ?? new Date(Date.now() + 7 * 864e5),
        tries: opts.codeTries ?? 0,
        // Sent "long ago" so a resend is allowed straight away.
        sentAt: new Date(Date.now() - 5 * 60_000),
      }),
    );
  }

  return { id: userId, email, password, name, businessName, cardId: card.id, publicId: card.publicId, approvalCode };
}

export type FixtureOwner = { id: string; email: string; password: string; totpSecret: string; backupCodes: string[] };

/** An owner with an Argon2id password and two-factor in Better Auth's storage format. */
export async function makeOwnerAccount(opts: { email?: string; password?: string } = {}): Promise<FixtureOwner> {
  const email = (opts.email ?? uniqueEmail("owner")).toLowerCase();
  const password = opts.password ?? PASSWORD;
  const totpSecret = generateRandomString(32);
  const backupCodes = Array.from({ length: 10 }, () => {
    const c = generateRandomString(10, "a-z", "0-9", "A-Z");
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
  const key = config().BETTER_AUTH_SECRET;
  const [passwordHash, secret, codes] = await Promise.all([
    hashPassword(password),
    symmetricEncrypt({ key, data: totpSecret }),
    symmetricEncrypt({ key, data: JSON.stringify(backupCodes) }),
  ]);
  const id = await withSystem(async (tx) => {
    const [row] = await tx
      .insert(users)
      .values({ name: "Owner", email, role: "owner", status: "approved", emailVerified: true, twoFactorEnabled: true, approvedAt: new Date() })
      .returning({ id: users.id });
    await tx.insert(accounts).values({ accountId: row!.id, providerId: "credential", userId: row!.id, password: passwordHash });
    await tx.insert(twoFactors).values({ userId: row!.id, secret, backupCodes: codes, verified: true });
    return row!.id;
  });
  return { id, email, password, totpSecret, backupCodes };
}

/** The TOTP code for the current step (+ offset steps). */
export async function totpCode(secret: string, offsetSteps = 0): Promise<string> {
  const step = Math.floor(Date.now() / 30_000) + offsetSteps;
  return createOTP(secret, { digits: 6, period: 30 }).hotp(step);
}

/** Seconds until the next 30-second TOTP step starts. */
export const secondsLeftInStep = () => 30 - (Math.floor(Date.now() / 1000) % 30);
