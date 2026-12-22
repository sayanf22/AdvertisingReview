import { and, eq } from "drizzle-orm";
import { withSystem } from "../db/context";
import { accounts, users } from "../db/schema";

/** Account lookups shared by the sign-in plugin and the Better Auth hooks. */

export type AccountRow = {
  id: string;
  email: string;
  name: string;
  role: "owner" | "staff" | "user";
  status: "pending" | "approved" | "suspended" | "rejected";
  emailVerified: boolean;
  activatedAt: Date | null;
  twoFactorEnabled: boolean;
  businessName: string | null;
};

const columns = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  status: users.status,
  emailVerified: users.emailVerified,
  activatedAt: users.activatedAt,
  twoFactorEnabled: users.twoFactorEnabled,
  businessName: users.businessName,
};

/** The account and its Argon2id hash (credential provider), by normalized email. */
export async function findCredentialByEmail(email: string): Promise<(AccountRow & { passwordHash: string | null }) | null> {
  const rows = await withSystem((tx) =>
    tx
      .select({ ...columns, passwordHash: accounts.password })
      .from(users)
      .leftJoin(accounts, and(eq(accounts.userId, users.id), eq(accounts.providerId, "credential")))
      .where(eq(users.email, email))
      .limit(1),
  );
  return rows[0] ?? null;
}

export async function findAccountById(userId: string): Promise<AccountRow | null> {
  const rows = await withSystem((tx) => tx.select(columns).from(users).where(eq(users.id, userId)).limit(1));
  return rows[0] ?? null;
}

/** Password reset only works for activated user accounts (plan section 4 step 5, threat 6a). Owners use recovery codes. */
export function canResetPassword(a: AccountRow | null): a is AccountRow {
  return !!a && a.role === "user" && a.status === "approved" && a.emailVerified && a.activatedAt !== null;
}
