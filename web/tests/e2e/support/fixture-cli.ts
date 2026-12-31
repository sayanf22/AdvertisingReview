import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import sharp from "sharp";
import { formatId, ID_LENGTH } from "@/lib/codes";
import { parseProfile } from "@/lib/profile-schema";
import { starterProfile } from "@/lib/profiles";
import { applyPreset, getPreset } from "@/lib/templates";
import { randomCrockford } from "@/server/crypto";
import { closeDb } from "@/server/db";
import { withSystem } from "@/server/db/context";
import { batches, profiles, qrCodes, users } from "@/server/db/schema";
import { storeUpload } from "@/server/media/store";
import { makeOwnerAccount, makeUserAccount, type AccountState } from "../../support/fixtures";
import { setConsoleCaps } from "../../support/pg-admin";

/**
 * Database fixtures for the browser tests, run with `node --import tsx` in the stack's environment
 * (tests/e2e/support/helpers.ts `fixture()`): prints one JSON line.
 *
 *   owner [--role admin] [--legacy-totp]
 *                         a console account with email + password: a superadmin (default) or an admin;
 *                         --legacy-totp also writes the two_factors row an account had before
 *   user <state>          a card user: pending | approved | active | suspended
 *   page-user <phone>     an active user with that phone on the account and the profile row the
 *                         owner's approval creates (slug, no page type yet), ready for onboarding
 *   shop <stock>          an active business with a published page, and a batch with <stock> cards
 *                         In stock plus one not in stock yet
 *   menu-page [dishes=60] an active shop with a published QR Menu (dishes, menu-list) of <dishes> dish
 *                         photos in 3 categories and a logo, all crops of tests/fixtures/phone-photo-menu.jpg
 *                         sized like the browser uploads them and stored through storeUpload
 *   rated-page <presetId> [googleUrl]
 *                         an active shop with a published Business or QR Menu page in that premade
 *                         template, the star rating block on (with that Google review link, or none)
 *   console-caps <admins> <superadmins>
 *                         the console seat caps of the test database (the run uses 1000 and 1000)
 *   free-seats <keepId>   every other console account gives up its seat (status rejected)
 */
async function main() {
  const [command, arg] = process.argv.slice(2);
  let out: unknown;
  if (command === "owner") {
    const flags = process.argv.slice(3);
    const role = flags.includes("admin") ? "admin" : "superadmin";
    out = await makeOwnerAccount({ role, legacyTotp: flags.includes("--legacy-totp") });
  }
  else if (command === "user") out = await makeUserAccount((arg ?? "active") as AccountState);
  else if (command === "page-user") {
    const user = await makeUserAccount("active", { phone: arg });
    const slug = `car-${randomCrockford(6).toLowerCase()}`;
    await withSystem((tx) => tx.insert(profiles).values({ userId: user.id, qrId: user.cardId, slug }));
    out = { ...user, slug };
  } else if (command === "shop") out = await shop(Number(arg ?? 2));
  else if (command === "menu-page") out = await menuPage(Number(arg ?? 60));
  else if (command === "rated-page") out = await ratedPage(arg ?? "b-classic", process.argv[4] ?? "");
  else if (command === "console-caps") {
    const database = new URL(process.env.DATABASE_URL ?? "").pathname.slice(1);
    await setConsoleCaps(database, Number(arg), Number(process.argv[4]));
    out = { ok: true };
  } else if (command === "free-seats") {
    await withSystem((tx) =>
      tx
        .update(users)
        .set({ status: "rejected" })
        .where(and(inArray(users.role, ["owner", "staff"]), inArray(users.status, ["approved", "pending", "suspended"]), notInArray(users.id, [arg ?? ""]))),
    );
    out = { ok: true };
  }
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

/**
 * An active shop with a published QR Menu in dishes mode (template menu-list): `dishes` dish photos split
 * over 3 categories, and a logo. Each image is a different crop of the 12 MP fixture photo, resized like
 * the browser uploads it (dish 640 px, logo 480 px, JPEG 95) and stored through storeUpload, so the files
 * are exactly what a real upload leaves behind (page-weight.spec.ts).
 */
async function menuPage(dishes: number) {
  const user = await makeUserAccount("active");
  const slug = `menu-${randomCrockford(6).toLowerCase()}`;
  const photo = readFileSync(path.join("tests", "fixtures", "phone-photo-menu.jpg"));
  const meta = await sharp(photo).metadata();
  const turned = (meta.orientation ?? 1) >= 5;
  const fullWidth = turned ? meta.height! : meta.width!;
  const fullHeight = turned ? meta.width! : meta.height!;
  const upload = async (i: number, kind: "dish" | "logo", width: number, height: number) => {
    const cropWidth = kind === "dish" ? 1200 : 900;
    const cropHeight = 900;
    const left = (i * 263) % (fullWidth - cropWidth + 1);
    const top = (i * 181) % (fullHeight - cropHeight + 1);
    const buffer = await sharp(photo)
      .rotate()
      .extract({ left, top, width: cropWidth, height: cropHeight })
      .resize(width, height)
      .jpeg({ quality: 95 })
      .toBuffer();
    const stored = await storeUpload(user.id, kind, buffer);
    if (stored.kind !== "ok") throw new Error(`menu-page: ${kind} upload refused (${stored.status})`);
    return stored.url;
  };

  const logoUrl = await upload(dishes, "logo", 480, 480);
  const perCategory = Math.ceil(dishes / 3);
  const titles = ["Starters", "Mains", "Desserts"];
  const menu = await Promise.all(
    titles.map(async (title, c) => {
      const items = [];
      for (let i = c * perCategory; i < Math.min(dishes, (c + 1) * perCategory); i++) {
        items.push({ id: `d${i}`, name: `Dish ${i + 1}`, price: "120", veg: i % 2 === 0, img: await upload(i, "dish", 640, 480) });
      }
      return { id: `c${c + 1}`, title, items };
    }),
  );
  const profile = { ...starterProfile("menu", user.businessName), slug, logoUrl, menuMode: "dishes" as const, template: "menu-list" as const, menu };
  if (parseProfile(profile) === null) throw new Error("menu-page: the profile does not pass parseProfile");

  await withSystem(async (tx) => {
    await tx.update(users).set({ kind: "menu" }).where(eq(users.id, user.id));
    await tx.insert(profiles).values({
      userId: user.id,
      qrId: user.cardId,
      slug,
      kind: "menu",
      draft: profile,
      draftUpdatedAt: new Date(),
      published: profile,
      publishedAt: new Date(),
      publishedVersion: 1,
    });
  });
  return { ...user, slug, dishes };
}

/** An active shop whose published page uses premade template `presetId` with the star rating block on. */
async function ratedPage(presetId: string, googleUrl: string) {
  const preset = getPreset(presetId);
  if (!preset || (preset.kind !== "business" && preset.kind !== "menu")) throw new Error(`rated-page: not a Business or QR Menu preset: ${presetId}`);
  const user = await makeUserAccount("active");
  const slug = `rated-${randomCrockford(6).toLowerCase()}`;
  const kind = preset.kind;
  const page = { ...applyPreset(starterProfile(kind, user.businessName), preset), slug, reviews: { enabled: true, googleUrl } };
  if (parseProfile(page) === null) throw new Error("rated-page: the profile does not pass parseProfile");
  await withSystem(async (tx) => {
    await tx.update(users).set({ kind }).where(eq(users.id, user.id));
    await tx.insert(profiles).values({
      userId: user.id,
      qrId: user.cardId,
      slug,
      kind,
      draft: page,
      draftUpdatedAt: new Date(),
      published: page,
      publishedAt: new Date(),
      publishedVersion: 1,
    });
  });
  return { ...user, slug };
}
main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
