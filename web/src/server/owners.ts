import { and, eq } from "drizzle-orm";
import { withSystem } from "./db/context";
import { users } from "./db/schema";
import { type EmailData, type EmailKind } from "./email/templates";
import { sendEmailLater } from "./email/queue";

/** Owner alerts (plan section 14): every approved owner account gets them. */
export async function ownerEmails(): Promise<string[]> {
  const rows = await withSystem((tx) =>
    tx
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.role, "owner"), eq(users.status, "approved"))),
  );
  return rows.map((r) => r.email);
}

/** Queues an alert for every owner. Call after the transaction commits; never throws. */
export function alertOwners<K extends EmailKind>(kind: K, data: EmailData[K]): void {
  ownerEmails()
    .then((emails) => {
      for (const email of emails) sendEmailLater(kind, email, data);
    })
    .catch(() => {
      /* sendEmailLater logs its own failures; a lookup failure only loses the alert */
    });
}
