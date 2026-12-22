import { eq } from "drizzle-orm";
import type { Account } from "@/lib/types";
import { withUser } from "../db/context";
import { profiles, qrCodes, users } from "../db/schema";

/**
 * GET /api/me: the signed-in user's account in the `Account` shape of src/lib/types.ts, without the
 * demo-only fields (password, approval code, reset token, session version, claim card). `qrId` is the
 * card the page is bound to (after a card replacement, the new one).
 */

export type MeAccount = Pick<Account, "email" | "ownerName" | "businessName" | "phone" | "businessSlug" | "qrId" | "kind" | "status" | "activatedAt" | "createdAt"> & {
  source: "request";
};

export async function accountOf(userId: string): Promise<MeAccount | null> {
  return withUser(userId, async (tx) => {
    const [row] = await tx
      .select({
        email: users.email,
        name: users.name,
        businessName: users.businessName,
        phone: users.phone,
        kind: users.kind,
        status: users.status,
        activatedAt: users.activatedAt,
        createdAt: users.createdAt,
        slug: profiles.slug,
        publicId: qrCodes.publicId,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(qrCodes, eq(qrCodes.id, profiles.qrId))
      .where(eq(users.id, userId));
    if (!row) return null;
    const account: MeAccount = {
      email: row.email,
      ownerName: row.name,
      businessName: row.businessName ?? "",
      status: row.status,
      source: "request",
      createdAt: row.createdAt.toISOString(),
    };
    if (row.phone) account.phone = row.phone;
    if (row.slug) account.businessSlug = row.slug;
    if (row.publicId) account.qrId = row.publicId;
    if (row.kind) account.kind = row.kind;
    if (row.activatedAt) account.activatedAt = row.activatedAt.toISOString();
    return account;
  });
}
