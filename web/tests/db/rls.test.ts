import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { closeDb, getPool } from "@/server/db";
import { withOwner, withPublic, withSystem, withUser } from "@/server/db/context";
import { dailyStats, media, pageReviews, profiles, scanEvents, users } from "@/server/db/schema";
import { expectPgError, makeActiveAccount, rawClient } from "./rows";

/** D16: Row-Level Security isolates users; visitors read only published data through SECURITY DEFINER functions. */

type Account = Awaited<ReturnType<typeof makeActiveAccount>>;
let a: Account;
let b: Account;

async function seed(acc: Account) {
  await withSystem(async (tx) => {
    await tx.insert(media).values({ userId: acc.user.id, kind: "logo", bytes: 1000, width: 64, height: 64 });
    await tx.insert(scanEvents).values({ qrId: acc.card.id, userId: acc.user.id, medium: "qr", visitorHash: Buffer.alloc(32, 1) });
    await tx.insert(dailyStats).values({ profileId: acc.profile.id, userId: acc.user.id, day: "2026-12-20", views: 3 });
    await tx.insert(pageReviews).values({ profileId: acc.profile.id, userId: acc.user.id, stars: 2, message: "Slow service", visitorHash: Buffer.alloc(32, 2) });
  });
}

beforeAll(async () => {
  a = await makeActiveAccount({ draft: "Draft A secret", published: "Live A" });
  b = await makeActiveAccount({ draft: "Draft B secret", published: "Live B" });
  await seed(a);
  await seed(b);
});

afterAll(closeDb);

const ours = [() => a, () => b];

describe("isolation between users", () => {
  it("each user sees only their own profiles, media, scan events, stats and star ratings", async () => {
    for (const get of ours) {
      const me = get();
      const rows = await withUser(me.user.id, async (tx) => ({
        profiles: await tx.select().from(profiles),
        media: await tx.select().from(media),
        scans: await tx.select().from(scanEvents),
        stats: await tx.select().from(dailyStats),
        reviews: await tx.select().from(pageReviews),
      }));
      for (const list of Object.values(rows)) {
        expect(list.length).toBeGreaterThan(0);
        for (const row of list) expect(row.userId).toBe(me.user.id);
      }
    }
  });

  it("user A cannot read B's page by id (IDOR)", async () => {
    const rows = await withUser(a.user.id, (tx) => tx.select().from(profiles).where(eq(profiles.id, b.profile.id)));
    expect(rows).toEqual([]);
  });

  it("user A cannot update or delete B's rows", async () => {
    const updated = await withUser(a.user.id, (tx) =>
      tx.update(profiles).set({ draft: null }).where(eq(profiles.id, b.profile.id)).returning(),
    );
    expect(updated).toEqual([]);
    const deleted = await withUser(a.user.id, (tx) => tx.delete(media).where(eq(media.userId, b.user.id)).returning());
    expect(deleted).toEqual([]);
    const [still] = await withSystem((tx) => tx.select().from(profiles).where(eq(profiles.id, b.profile.id)));
    expect(still?.draft?.name).toBe("Draft B secret");
  });

  it("user A cannot write rows owned by B", async () => {
    await expectPgError(
      withUser(a.user.id, (tx) => tx.insert(media).values({ userId: b.user.id, kind: "logo", bytes: 1, width: 1, height: 1 })),
      { code: "42501", message: /row-level security/ },
    );
    await expectPgError(
      withUser(a.user.id, (tx) => tx.update(media).set({ userId: b.user.id }).where(eq(media.userId, a.user.id))),
      { code: "42501", message: /row-level security/ },
    );
  });

  it("withUser refuses a non-uuid id", async () => {
    await expect(withUser("' or 1=1 --", async () => 1)).rejects.toThrow("invalid user id");
  });
});

describe("no context", () => {
  it("without app.user_id, user-owned tables return zero rows and no error", async () => {
    const pool = getPool();
    for (const table of ["profiles", "media", "scan_events", "link_events", "alert_events", "daily_stats", "page_reviews"]) {
      const { rows } = await pool.query(`select count(*)::int as n from ${table}`);
      expect(rows[0].n, table).toBe(0);
    }
    expect(await withPublic((tx) => tx.select().from(profiles))).toEqual([]);
  });

  it("the setting does not leak to the next transaction on the same connection", async () => {
    const client = await getPool().connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.user_id', $1, true), set_config('app.role', 'owner', true)", [a.user.id]);
      expect((await client.query("select count(*)::int as n from profiles")).rows[0].n).toBeGreaterThan(1);
      await client.query("commit");
      expect((await client.query("select count(*)::int as n from profiles")).rows[0].n).toBe(0);
    } finally {
      client.release();
    }
  });

  it("owner and system contexts see every user's rows", async () => {
    for (const run of [withOwner, withSystem]) {
      const ids = await run((tx) =>
        tx.select({ userId: profiles.userId }).from(profiles).where(inArray(profiles.userId, [a.user.id, b.user.id])),
      );
      expect(new Set(ids.map((r) => r.userId))).toEqual(new Set([a.user.id, b.user.id]));
    }
  });
});

describe("public read functions", () => {
  type PageRow = { slug: string; published: { name: string } | null; page_active: boolean };
  const bySlug = (slug: string) =>
    withPublic(async (tx) => (await tx.execute<PageRow>(sql`select * from public_profile_by_slug(${slug})`)).rows);

  it("public_profile_by_slug returns the published version, never the draft", async () => {
    const rows = await bySlug(a.profile.slug);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.published?.name).toBe("Live A");
    expect(rows[0]!.page_active).toBe(true);
    expect(Object.keys(rows[0]!)).not.toContain("draft");
    expect(JSON.stringify(rows)).not.toContain("Draft A secret");
  });

  it("an unpublished page returns no row", async () => {
    const c = await makeActiveAccount({ draft: "Only a draft", published: null });
    expect(await bySlug(c.profile.slug)).toEqual([]);
    expect(await bySlug("no-such-page")).toEqual([]);
  });

  it("a suspended account returns page_active = false and no content", async () => {
    const c = await makeActiveAccount({ published: "Was live" });
    await withSystem((tx) => tx.update(users).set({ status: "suspended" }).where(eq(users.id, c.user.id)));
    const rows = await bySlug(c.profile.slug);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.page_active).toBe(false);
    expect(rows[0]!.published).toBeNull();
  });

  it("public_card_destination and public_card_state answer for active and unknown cards", async () => {
    type Dest = { qr_id: string; user_id: string; slug: string; published: boolean };
    type State = { status: string; business_name: string | null; published: boolean };
    const dest = await withPublic(
      async (tx) => (await tx.execute<Dest>(sql`select * from public_card_destination(${a.card.publicId})`)).rows,
    );
    expect(dest).toEqual([{ qr_id: a.card.id, user_id: a.user.id, profile_id: a.profile.id, slug: a.profile.slug, published: true }]);

    const state = await withPublic(async (tx) => (await tx.execute<State>(sql`select * from public_card_state(${a.card.publicId})`)).rows);
    expect(state[0]).toMatchObject({ status: "active", business_name: "Mehra Sweets", published: true });

    for (const fn of ["public_card_destination", "public_card_state"]) {
      const none = await withPublic(async (tx) => (await tx.execute(sql`select * from ${sql.raw(fn)}('000000000000')`)).rows);
      expect(none, fn).toEqual([]);
    }
  });

  it("public functions are not executable by roles other than dtt_app", async () => {
    const client = await rawClient(inject("db").adminUrl);
    try {
      const { rows } = await client.query(
        "select has_function_privilege('public', 'public_profile_by_slug(text)', 'execute') as public_exec, has_function_privilege('dtt_app', 'public_profile_by_slug(text)', 'execute') as app_exec",
      );
      expect(rows[0]).toEqual({ public_exec: false, app_exec: true });
    } finally {
      await client.end();
    }
  });
});

describe("least privilege", () => {
  it("dtt_app cannot create or alter tables", async () => {
    await expectPgError(withSystem((tx) => tx.execute(sql`create table sneaky (id int)`)), { code: "42501" });
    await expectPgError(withSystem((tx) => tx.execute(sql`alter table profiles disable row level security`)), {
      code: "42501",
    });
  });

  it("dtt_app cannot create temporary tables (no TEMP on the database)", async () => {
    await expectPgError(withSystem((tx) => tx.execute(sql`create temp table shadow (id int)`)), { code: "42501" });
  });

  it("a new function from dtt_migrator is not executable by PUBLIC or dtt_app until granted", async () => {
    const client = await rawClient(inject("db").migratorUrl);
    try {
      await client.query("begin");
      await client.query("create function public.probe_new_function() returns int language sql security definer as 'select 1'");
      const { rows } = await client.query(
        "select has_function_privilege('public', 'public.probe_new_function()', 'execute') as public_exec, has_function_privilege('dtt_app', 'public.probe_new_function()', 'execute') as app_exec",
      );
      expect(rows[0]).toEqual({ public_exec: false, app_exec: false });
    } finally {
      await client.query("rollback");
      await client.end();
    }
  });
});
