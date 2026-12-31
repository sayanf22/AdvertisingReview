import { and, inArray, notInArray } from "drizzle-orm";
import { inject } from "vitest";
import { withSystem } from "@/server/db/context";
import { users } from "@/server/db/schema";
import { setConsoleCaps } from "./pg-admin";

/**
 * Console seat helpers for the API tests (console accounts D5). The run raises the caps to 1000 because
 * every file makes its own fixture owners; a test that checks the caps sets the real ones (2 and 2) and
 * frees every other console seat first.
 */

/** Sets the seat caps of the test database (as the superuser; dtt_app can't). */
export async function withConsoleCaps(admins = 2, superadmins = 2) {
  await setConsoleCaps(inject("stack").db.name, admins, superadmins);
}

/** Back to the run's caps (1000 and 1000). */
export async function restoreConsoleCaps() {
  await setConsoleCaps(inject("stack").db.name, 1000, 1000);
}

/**
 * Every console account except `keepIds` gives up its seat (status rejected), so a test starts with only
 * its own accounts. Keep at least one approved superadmin in `keepIds`: the database refuses to take the
 * last one away.
 */
export async function freeConsoleSeats(keepIds: string[]) {
  await withSystem((tx) =>
    tx
      .update(users)
      .set({ status: "rejected" })
      .where(and(inArray(users.role, ["owner", "staff"]), inArray(users.status, ["approved", "pending", "suspended"]), notInArray(users.id, keepIds))),
  );
}
