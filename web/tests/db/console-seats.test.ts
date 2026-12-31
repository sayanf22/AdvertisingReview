import { randomBytes } from "node:crypto";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { closeDb } from "@/server/db";
import { withSystem } from "@/server/db/context";
import { users } from "@/server/db/schema";
import { setConsoleCaps } from "../support/pg-admin";
import { expectPgError, makeUser, pgError, rawClient } from "./rows";

/**
 * Console seat caps (drizzle/0013_console_accounts.sql, trigger console_seat_guard): at most 2 admins
 * (role staff) and 2 superadmins (role owner) hold a seat, and the last approved superadmin can't go.
 * The run raises the caps to 1000 (db-global-setup); this file sets them to 2 for its own duration.
 */

const tag = () => randomBytes(4).toString("hex");
const makeAdmin = (values: Partial<typeof users.$inferInsert> = {}) =>
  makeUser({ name: "Admin", role: "staff", emailVerified: true, ...values });
const makeSuperadmin = (values: Partial<typeof users.$inferInsert> = {}) =>
  makeUser({ name: "Superadmin", role: "owner", emailVerified: true, ...values });

/** Every other console row (from earlier tests and files) gives up its seat; `keep` stay as they are. */
async function freeSeats(keep: string[]) {
  await withSystem((tx) =>
    tx
      .update(users)
      .set({ status: "rejected" })
      .where(and(inArray(users.role, ["owner", "staff"]), notInArray(users.id, keep))),
  );
}

let keeper: { id: string };

beforeAll(async () => {
  await setConsoleCaps(inject("db").name, 1000, 1000);
  keeper = await makeSuperadmin();
  await freeSeats([keeper.id]);
  await setConsoleCaps(inject("db").name, 2, 2);
});

beforeEach(async () => {
  await freeSeats([keeper.id]);
});

afterAll(async () => {
  await setConsoleCaps(inject("db").name, 1000, 1000);
  await closeDb();
});

const insertAdmin = (client: pg.Client, role = "staff") =>
  client.query("insert into users (name, email, role, status) values ('Admin', $1, $2, 'pending')", [
    `seat-${tag()}@example.test`,
    role,
  ]);

/** Two transactions on two connections insert at the same time; returns how many committed. */
async function parallelInserts(role: string) {
  const url = inject("db").appUrl;
  const clients = [await rawClient(url), await rawClient(url)];
  try {
    const run = async (client: pg.Client) => {
      await client.query("begin");
      try {
        await insertAdmin(client, role);
        await new Promise((resolve) => setTimeout(resolve, 150));
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
    };
    return await Promise.allSettled(clients.map(run));
  } finally {
    await Promise.all(clients.map((c) => c.end()));
  }
}

describe("console seat caps", () => {
  it("a third admin is refused", async () => {
    await makeAdmin();
    await makeAdmin({ status: "pending" });
    await expectPgError(makeAdmin({ status: "suspended" }), { code: "23514", constraint: "console_admin_cap" });
  });

  it("two connections inserting the 2nd and 3rd admin at once: exactly one commits", async () => {
    await makeAdmin();
    const results = await parallelInserts("staff");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(pgError(failed.reason).constraint).toBe("console_admin_cap");
  });

  it("a third superadmin is refused, also as a promotion or when re-enabling a removed one", async () => {
    await makeSuperadmin({ status: "pending" });
    await expectPgError(makeSuperadmin(), { code: "23514", constraint: "console_superadmin_cap" });

    const admin = await makeAdmin();
    await expectPgError(
      withSystem((tx) => tx.update(users).set({ role: "owner" }).where(eq(users.id, admin.id))),
      { code: "23514", constraint: "console_superadmin_cap" },
    );
    const removed = await makeSuperadmin({ status: "rejected" });
    await expectPgError(
      withSystem((tx) => tx.update(users).set({ status: "approved" }).where(eq(users.id, removed.id))),
      { code: "23514", constraint: "console_superadmin_cap" },
    );
  });

  it("two connections inserting the 2nd and 3rd superadmin at once: exactly one commits", async () => {
    const results = await parallelInserts("owner");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(pgError(failed.reason).constraint).toBe("console_superadmin_cap");
  });

  it("a removed (rejected) account holds no seat; status changes inside the seat don't count again", async () => {
    await makeAdmin({ status: "rejected" });
    await makeAdmin({ status: "rejected" });
    const a = await makeAdmin({ status: "pending" });
    await makeAdmin();
    for (const status of ["approved", "suspended", "approved"] as const) {
      await withSystem((tx) => tx.update(users).set({ status }).where(eq(users.id, a.id)));
    }
    expect((await withSystem((tx) => tx.select().from(users).where(eq(users.id, a.id))))[0]!.status).toBe("approved");
  });

  it("the only approved superadmin can't be demoted, disabled, removed or deleted", async () => {
    const only = { code: "23514", constraint: "console_last_superadmin" };
    const byId = eq(users.id, keeper.id);
    await expectPgError(withSystem((tx) => tx.update(users).set({ role: "staff" }).where(byId)), only);
    await expectPgError(withSystem((tx) => tx.update(users).set({ status: "suspended" }).where(byId)), only);
    await expectPgError(withSystem((tx) => tx.update(users).set({ status: "rejected" }).where(byId)), only);
    await expectPgError(withSystem((tx) => tx.delete(users).where(byId)), only);
    // A pending (invited) superadmin is not approved, so it doesn't count as a second one.
    await makeSuperadmin({ status: "pending" });
    await expectPgError(withSystem((tx) => tx.update(users).set({ status: "suspended" }).where(byId)), only);
  });

  it("with a second approved superadmin, one of them can be demoted, disabled and re-enabled", async () => {
    const second = await makeSuperadmin();
    const byId = eq(users.id, second.id);
    await withSystem((tx) => tx.update(users).set({ status: "suspended" }).where(byId));
    await withSystem((tx) => tx.update(users).set({ status: "approved" }).where(byId));
    await withSystem((tx) => tx.update(users).set({ role: "staff" }).where(byId));
    const [row] = await withSystem((tx) => tx.select().from(users).where(byId));
    expect(row!.role).toBe("staff");
    // Now the keeper is the only approved superadmin again.
    await expectPgError(withSystem((tx) => tx.delete(users).where(eq(users.id, keeper.id))), {
      constraint: "console_last_superadmin",
    });
  });

  it("shop users are not counted", async () => {
    await makeAdmin();
    await makeAdmin();
    const shop = await makeUser();
    await withSystem((tx) => tx.update(users).set({ status: "suspended" }).where(eq(users.id, shop.id)));
    await withSystem((tx) => tx.delete(users).where(eq(users.id, shop.id)));
  });

  it("dtt_app can read console_settings but not change it", async () => {
    const client = await rawClient(inject("db").appUrl);
    try {
      const { rows } = await client.query("select max_admins, max_superadmins from console_settings");
      expect(rows).toEqual([{ max_admins: 2, max_superadmins: 2 }]);
      for (const statement of [
        "update console_settings set max_admins = 1000",
        "insert into console_settings (id) values (1)",
        "delete from console_settings",
        "truncate console_settings",
      ]) {
        await expectPgError(client.query(statement), { code: "42501" });
      }
    } finally {
      await client.end();
    }
  });
});
