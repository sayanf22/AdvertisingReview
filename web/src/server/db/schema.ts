import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { Profile } from "../../lib/types";

/**
 * Database schema (docs/qr-claim-implementation-plan.md section 11, plan.md A4).
 *
 * Property names are camelCase, columns snake_case. Better Auth tables use the field names Better Auth
 * 1.7.31 expects (its drizzle adapter looks columns up by property name, `usePlural: true`).
 *
 * Rules that live in SQL migrations, not here (drizzle/0002_security.sql):
 * - `profiles_qr_unique` (one QR per page, one page per QR) and the `qr_binding_guard` trigger
 *   (account_id is set once; a retired QR stays retired), copied verbatim from plan section 5;
 * - audit_log is insert-only (trigger + grants); dtt_app has no DELETE on qr_codes;
 * - Row-Level Security on profiles, media, scan_events, link_events, alert_events, daily_stats
 *   (and deletion_requests in 0009, page_reviews in 0012);
 * - SECURITY DEFINER read functions for public pages and scans;
 * - console seat caps: the `console_seat_guard` trigger on users and the read-only console_settings
 *   row (drizzle/0013_console_accounts.sql).
 */

const tz = (name: string) => timestamp(name, { withTimezone: true });
const citext = customType<{ data: string }>({ dataType: () => "citext" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const userRole = pgEnum("user_role", ["owner", "staff", "user"]);
export const userStatus = pgEnum("user_status", ["pending", "approved", "suspended", "rejected"]);
export const profileKind = pgEnum("profile_kind", ["menu", "personal", "business", "vehicle"]);
/** Card lifecycle, plan section 2. `retired` is final. */
export const qrStatus = pgEnum("qr_status", [
  "generated",
  "in_stock",
  "sold",
  "claim_pending",
  "approved",
  "active",
  "held",
  "suspended",
  "retired",
]);
export const claimStatus = pgEnum("claim_status", ["pending", "approved", "rejected", "activated"]);
export const batchStatus = pgEnum("batch_status", ["generating", "ready", "failed"]);
/** qr = camera scan of /q, nfc = tap on /t, link = page view from a shared /p link (D20). */
export const scanMedium = pgEnum("scan_medium", ["qr", "nfc", "link"]);
export const deviceClass = pgEnum("device_class", ["mobile", "tablet", "desktop", "other"]);
export const linkKind = pgEnum("link_kind", ["whatsapp", "instagram", "website", "maps", "phone", "email", "reviews", "link"]);
export const mediaKind = pgEnum("media_kind", ["logo", "bg", "gallery", "menu_page", "dish"]);

/* ------------------------------------------------------------------------------------------------ */
/* Better Auth (users, sessions, accounts, verifications, two_factors, passkeys, rate_limits)        */
/* ------------------------------------------------------------------------------------------------ */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: citext("email").notNull().unique("users_email_unique"),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    /** Former Better Auth twoFactor plugin field. Unused since console accounts; kept for rollback. */
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    role: userRole("role").notNull().default("user"),
    status: userStatus("status").notNull().default("pending"),
    /** Page type, chosen on first sign-in. Null until onboarding is done. */
    kind: profileKind("kind"),
    phone: text("phone"),
    businessName: text("business_name"),
    approvedAt: tz("approved_at"),
    approvedBy: uuid("approved_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    /** Set when the approval code is entered (the card is bound at the same moment). */
    activatedAt: tz("activated_at"),
    /**
     * The Privacy Notice and Terms the person agreed to at card sign-up (NOTICE_VERSION in
     * src/lib/legal.ts) and when. Null for accounts made before consent was asked, and for owners.
     */
    consentVersion: text("consent_version"),
    consentedAt: tz("consented_at"),
    /**
     * Set when the owner erased the account after a deletion request (src/server/owner/erase.ts). The row
     * stays, anonymised, because its cards stay bound to it for good and the audit log refers to it.
     */
    erasedAt: tz("erased_at"),
  },
  (t) => [
    check("users_email_length", sql`char_length(${t.email}) between 3 and 254`),
    check("users_name_length", sql`char_length(${t.name}) between 1 and 120`),
    check("users_business_length", sql`${t.businessName} is null or char_length(${t.businessName}) between 1 and 120`),
    check("users_phone_e164", sql`${t.phone} is null or ${t.phone} ~ '^\\+[1-9][0-9]{7,14}$'`),
    index("users_status_idx").on(t.status, t.createdAt),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expiresAt: tz("expires_at").notNull(),
    token: text("token").notNull().unique("sessions_token_unique"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Idle timeout (D10): updated at most once a minute by the session wrapper. */
    lastSeenAt: tz("last_seen_at").notNull().defaultNow(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId), index("sessions_expires_at_idx").on(t.expiresAt)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: tz("access_token_expires_at"),
    refreshTokenExpiresAt: tz("refresh_token_expires_at"),
    scope: text("scope"),
    /** Argon2id hash (credential provider only). */
    password: text("password"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("accounts_user_id_idx").on(t.userId),
    uniqueIndex("accounts_provider_account_unique").on(t.providerId, t.accountId),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: tz("expires_at").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/** Former Better Auth twoFactor plugin (owner TOTP). Unused since console accounts; kept for rollback. */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: tz("locked_until"),
  },
  (t) => [index("two_factors_user_id_idx").on(t.userId)],
);

/** Better Auth passkey plugin (owner only, D23). */
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: tz("created_at").defaultNow(),
    aaguid: text("aaguid"),
  },
  (t) => [index("passkeys_user_id_idx").on(t.userId), uniqueIndex("passkeys_credential_id_unique").on(t.credentialID)],
);

/** Better Auth's own limiter (`rateLimit.storage: "database"`), the second layer behind rate_limits_app. */
export const rateLimits = pgTable("rate_limits", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique("rate_limits_key_unique"),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/* ------------------------------------------------------------------------------------------------ */
/* Cards                                                                                              */
/* ------------------------------------------------------------------------------------------------ */

export const batches = pgTable(
  "batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Short display number (B-0001). */
    seq: integer("seq").generatedAlwaysAsIdentity().notNull().unique("batches_seq_unique"),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    /** QR design of the batch (module shape, eye style, colour), plan section 3.3. */
    design: jsonb("design").$type<Record<string, unknown>>().notNull().default({}),
    status: batchStatus("status").notNull().default("generating"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: tz("created_at").notNull().defaultNow(),
    printFileDownloadedAt: tz("print_file_downloaded_at"),
    /**
     * Set for "More cards for this shop" (new cards bound straight to this account). Such batches are
     * not listed on Batches or the Overview; their cards are the shop's.
     */
    issuedFor: uuid("issued_for").references((): AnyPgColumn => users.id),
  },
  (t) => [
    check("batches_size_range", sql`${t.size} between 1 and 5000`),
    check("batches_name_length", sql`char_length(${t.name}) between 1 and 60`),
  ],
);

export const qrCodes = pgTable(
  "qr_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 12 Crockford Base32 characters (~60 bits), printed as AR-XXXX-XXXX-XXXX. Never changes. */
    publicId: char("public_id", { length: 12 }).notNull().unique("qr_codes_public_id_unique"),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    status: qrStatus("status").notNull().default("generated"),
    /**
     * Unused since cards have no card code (FEAT-0). Kept, now nullable, so the previous release still
     * runs after a rollback (it reads these columns); drop it, with card_code_version, code_fails_*,
     * locked_until, claim_tickets and print_files, in a later release.
     */
    cardCodeHmac: bytea("card_code_hmac"),
    cardCodeVersion: integer("card_code_version").notNull().default(1),
    /** Set when the owner binds a card directly (replace, add from stock, new cards). There is no sale step any more. */
    soldAt: tz("sold_at"),
    soldBy: uuid("sold_by").references(() => users.id),
    claimId: uuid("claim_id").references((): AnyPgColumn => claims.id, { onDelete: "set null" }),
    /** The account this card opens. Set once when the approval code is entered; the trigger blocks any change. */
    accountId: uuid("account_id").references(() => users.id),
    codeFailsInRow: integer("code_fails_in_row").notNull().default(0),
    codeFailsTotal: integer("code_fails_total").notNull().default(0),
    lockedUntil: tz("locked_until"),
    signupsUsed: integer("signups_used").notNull().default(0),
    /**
     * Set when the owner switched this one card off (status `suspended`, reversible with switch on).
     * Null for a card suspended with its account, so reactivating the account leaves switched-off cards off.
     */
    switchedOffAt: tz("switched_off_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("qr_codes_public_id_format", sql`${t.publicId} ~ '^[0-9A-HJKMNP-TV-Z]{12}$'`),
    check("qr_codes_bound_when_active", sql`${t.status} not in ('active', 'suspended') or ${t.accountId} is not null`),
    check("qr_codes_switched_off_status", sql`${t.switchedOffAt} is null or ${t.status} = 'suspended'`),
    check(
      "qr_codes_counters",
      sql`${t.codeFailsInRow} >= 0 and ${t.codeFailsTotal} >= 0 and ${t.signupsUsed} >= 0 and ${t.cardCodeVersion} >= 1`,
    ),
    index("qr_codes_batch_status_idx").on(t.batchId, t.status),
    index("qr_codes_status_idx").on(t.status),
    index("qr_codes_account_id_idx").on(t.accountId),
    /** Batch preview: the first N public ids of a batch without sorting the whole batch. */
    index("qr_codes_batch_public_idx").on(t.batchId, t.publicId),
    /** Foreign-key checks when a claim or user is deleted; most cards have neither, hence partial. */
    index("qr_codes_claim_id_idx").on(t.claimId).where(sql`${t.claimId} is not null`),
    index("qr_codes_sold_by_idx").on(t.soldBy).where(sql`${t.soldBy} is not null`),
  ],
);

/** Unused since FEAT-0 (no card code step). Kept for a rollback to the previous release; drop later. */
export const claimTickets = pgTable(
  "claim_tickets",
  {
    /** SHA-256 of the 32-byte cookie token. */
    tokenHash: bytea("token_hash").primaryKey(),
    qrId: uuid("qr_id")
      .notNull()
      .references(() => qrCodes.id),
    cardCodeVersion: integer("card_code_version").notNull(),
    expiresAt: tz("expires_at").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("claim_tickets_qr_id_idx").on(t.qrId), index("claim_tickets_expires_at_idx").on(t.expiresAt)],
);

export const claims = pgTable(
  "claims",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    qrId: uuid("qr_id")
      .notNull()
      .references(() => qrCodes.id),
    /** The pending user created with the sign-up. Rejecting deletes the user, and this row with it. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: citext("email").notNull(),
    name: text("name").notNull(),
    /** Null when left empty (a personal page): the card is then named after the person. */
    business: text("business"),
    /** Required at sign-up since FEAT-0 (Indian mobile, E.164); older rows may have none. */
    phone: text("phone"),
    status: claimStatus("status").notNull().default("pending"),
    ipHash: bytea("ip_hash"),
    userAgent: text("user_agent"),
    createdAt: tz("created_at").notNull().defaultNow(),
    decidedAt: tz("decided_at"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decisionNote: text("decision_note"),
  },
  (t) => [
    /** Only one sign-up per card can wait (plan section 4, step 3). */
    uniqueIndex("claims_one_open_per_card")
      .on(t.qrId)
      .where(sql`${t.status} in ('pending', 'approved')`),
    index("claims_status_created_idx").on(t.status, t.createdAt),
    index("claims_user_id_idx").on(t.userId),
  ],
);

/** 6-digit approval code: HMAC(CARD_PEPPER, "userId:code"), 7 days, 5 tries, single use. One live code per account. */
export const approvalCodes = pgTable(
  "approval_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .unique("approval_codes_user_unique")
      .references(() => users.id, { onDelete: "cascade" }),
    codeHmac: bytea("code_hmac").notNull(),
    expiresAt: tz("expires_at").notNull(),
    tries: integer("tries").notNull().default(0),
    sentAt: tz("sent_at").notNull().defaultNow(),
    usedAt: tz("used_at"),
  },
  (t) => [check("approval_codes_tries", sql`${t.tries} >= 0`)],
);

/**
 * Unused since FEAT-0: print files hold no secrets any more and are built on request. Old rows are
 * deleted by the hourly clean-up. Kept for a rollback to the previous release; drop later.
 */
export const printFiles = pgTable("print_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  batchId: uuid("batch_id")
    .notNull()
    .unique("print_files_batch_unique")
    .references(() => batches.id),
  ciphertext: bytea("ciphertext").notNull(),
  cardCodeVersion: integer("card_code_version").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  expiresAt: tz("expires_at").notNull(),
});

/* ------------------------------------------------------------------------------------------------ */
/* Pages, media, analytics (RLS by user_id)                                                           */
/* ------------------------------------------------------------------------------------------------ */

export const profiles = pgTable(
  "profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .unique("profiles_user_unique")
      .references(() => users.id),
    /**
     * The main card (My QR, attribution of shared-link views and alerts). Every active card of the
     * account opens this page (lookups join on user_id = qr_codes.account_id, drizzle/0007). Unique
     * through `profiles_qr_unique` (drizzle/0002_security.sql); trigger `profile_card_guard` keeps it
     * on one of the account's own cards.
     */
    qrId: uuid("qr_id")
      .notNull()
      .references(() => qrCodes.id),
    slug: text("slug").notNull().unique("profiles_slug_unique"),
    kind: profileKind("kind"),
    /** What the editor saves. Never shown to visitors. */
    draft: jsonb("draft").$type<Profile>(),
    draftUpdatedAt: tz("draft_updated_at"),
    /** What /p/{slug} shows. Null until the first publish. */
    published: jsonb("published").$type<Profile>(),
    publishedAt: tz("published_at"),
    publishedVersion: integer("published_version").notNull().default(0),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [check("profiles_slug_format", sql`${t.slug} ~ '^[a-z0-9-]{1,60}$'`)],
);

/** Uploaded images, stored as ${MEDIA_DIR}/{id}.webp (D18). */
export const media = pgTable(
  "media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: mediaKind("kind").notNull(),
    bytes: integer("bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("media_user_id_created_idx").on(t.userId, t.createdAt)],
);

/** One row per counted scan, tap or shared-link view (plan section 10). Kept 90 days. */
export const scanEvents = pgTable(
  "scan_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    qrId: uuid("qr_id")
      .notNull()
      .references(() => qrCodes.id),
    /** The card's account, copied for RLS. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    medium: scanMedium("medium").notNull(),
    /** HMAC(daily salt, ip + user agent); raw IPs are never stored. */
    visitorHash: bytea("visitor_hash").notNull(),
    deviceClass: deviceClass("device_class").notNull().default("other"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("scan_events_qr_created_idx").on(t.qrId, t.createdAt),
    index("scan_events_qr_visitor_created_idx").on(t.qrId, t.visitorHash, t.createdAt),
    index("scan_events_user_created_idx").on(t.userId, t.createdAt),
    /** Platform analytics, the roll-up bounds and the 90-day purge filter on time alone. */
    index("scan_events_created_idx").on(t.createdAt),
  ],
);

/** Button clicks: https links through /go (exact), tel/mailto through the beacon (approximate). Kept 90 days. */
export const linkEvents = pgTable(
  "link_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => profiles.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    linkId: text("link_id").notNull(),
    kind: linkKind("kind").notNull(),
    visitorHash: bytea("visitor_hash").notNull(),
    approximate: boolean("approximate").notNull().default(false),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("link_events_link_id_length", sql`char_length(${t.linkId}) between 1 and 40`),
    index("link_events_profile_created_idx").on(t.profileId, t.createdAt),
    index("link_events_user_created_idx").on(t.userId, t.createdAt),
    index("link_events_created_idx").on(t.createdAt),
  ],
);

/** Gaadi Hatao alerts sent from a vehicle page (D28). */
export const alertEvents = pgTable(
  "alert_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => profiles.id),
    qrId: uuid("qr_id")
      .notNull()
      .references(() => qrCodes.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    messageIndex: smallint("message_index").notNull(),
    ipHash: bytea("ip_hash").notNull(),
    delivered: boolean("delivered").notNull().default(false),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("alert_events_qr_created_idx").on(t.qrId, t.createdAt),
    index("alert_events_user_created_idx").on(t.userId, t.createdAt),
    index("alert_events_created_idx").on(t.createdAt),
  ],
);

/**
 * Star ratings from a Business or QR Menu page (POST /api/reviews/{slug}). 4-5 stars never carry a
 * message; 1-3 stars may carry the visitor's note (up to 500 characters). `visitor_hash` is the same daily
 * salted visitor hash as scan_events (no IP stored). Rows are deleted after 180 days (LIMITS.reviews.keepDays)
 * and on erasure. `user_id` is copied from the page for RLS.
 */
export const pageReviews = pgTable(
  "page_reviews",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stars: smallint("stars").notNull(),
    message: text("message"),
    visitorHash: bytea("visitor_hash").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("page_reviews_stars_range", sql`${t.stars} between 1 and 5`),
    check("page_reviews_message_rule", sql`${t.message} is null or (${t.stars} <= 3 and char_length(${t.message}) between 1 and 500)`),
    index("page_reviews_user_stars_idx").on(t.userId, t.stars),
    index("page_reviews_user_low_idx").on(t.userId, t.id).where(sql`${t.stars} <= 3`),
    index("page_reviews_profile_visitor_created_idx").on(t.profileId, t.visitorHash, t.createdAt),
    index("page_reviews_created_idx").on(t.createdAt),
  ],
);

/** Nightly roll-up, kept after raw events expire. */
export const dailyStats = pgTable(
  "daily_stats",
  {
    profileId: uuid("profile_id")
      .notNull()
      .references(() => profiles.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    day: date("day").notNull(),
    views: integer("views").notNull().default(0),
    visitors: integer("visitors").notNull().default(0),
    qrScans: integer("qr_scans").notNull().default(0),
    nfcTaps: integer("nfc_taps").notNull().default(0),
    linkViews: integer("link_views").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    alerts: integer("alerts").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.day] }), index("daily_stats_user_day_idx").on(t.userId, t.day)],
);

/* ------------------------------------------------------------------------------------------------ */
/* Security and housekeeping                                                                          */
/* ------------------------------------------------------------------------------------------------ */

/** Insert-only (trigger + grants). actor_id has no foreign key so rows survive any user deletion. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    target: text("target"),
    /** HMAC of the client IP (hkdf key "hmac:ip"). */
    ipHash: bytea("ip_hash"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("audit_log_action_length", sql`char_length(${t.action}) between 1 and 80`),
    index("audit_log_created_idx").on(t.createdAt),
    index("audit_log_actor_created_idx").on(t.actorId, t.createdAt),
    index("audit_log_target_idx").on(t.target),
  ],
);

/** Short pending-verification session after the right password, before the approval code (15 min). */
export const pendingVerifications = pgTable(
  "pending_verifications",
  {
    tokenHash: bytea("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: tz("expires_at").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("pending_verifications_user_id_idx").on(t.userId)],
);

/**
 * A shop's request to delete its account and data (DPDP Act section 12(3), FEAT-004). At most one open
 * request per account. The owner handles it with "Erase account and data" (src/server/owner/erase.ts),
 * which marks it done. Row-Level Security like the other user tables (drizzle/0009).
 */
export const deletionRequests = pgTable(
  "deletion_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("open"),
    /** Optional note from the shop. Cleared when the account is erased. */
    reason: text("reason"),
    createdAt: tz("created_at").notNull().defaultNow(),
    handledAt: tz("handled_at"),
    handledBy: uuid("handled_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  },
  (t) => [
    check("deletion_requests_status_check", sql`${t.status} in ('open', 'done')`),
    check("deletion_requests_reason_length", sql`${t.reason} is null or char_length(${t.reason}) <= 500`),
    uniqueIndex("deletion_requests_one_open").on(t.userId).where(sql`${t.status} = 'open'`),
    index("deletion_requests_status_created_idx").on(t.status, t.createdAt),
  ],
);

/**
 * Page addresses of erased shops (src/server/owner/erase.ts), so `uniqueSlug` never gives an old
 * /p/{slug} that people shared or search engines indexed to another shop. Only a keyed hash
 * (`hmac("slug", slug)`) is kept: the slug comes from a business or person's name.
 */
export const retiredSlugs = pgTable("retired_slugs", {
  slugHash: bytea("slug_hash").primaryKey(),
  retiredAt: tz("retired_at").notNull().defaultNow(),
});

/** Console step-up: a fresh password check for this session (valid 10 minutes, D21). */
export const ownerStepUps = pgTable("owner_step_ups", {
  sessionId: uuid("session_id")
    .primaryKey()
    .references(() => sessions.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  verifiedAt: tz("verified_at").notNull(),
});

/** Last accepted TOTP time-step per owner. Unused since console accounts; kept for rollback. */
export const totpLastStep = pgTable("totp_last_step", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  lastStep: bigint("last_step", { mode: "number" }).notNull(),
  updatedAt: tz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * Console seat caps (one row). Superadmin = role owner, admin = role staff. The trigger
 * `console_seat_guard` on users (drizzle/0013_console_accounts.sql) refuses more than `max_admins`
 * admins or `max_superadmins` superadmins holding a seat (approved, pending or suspended), and taking
 * the last approved superadmin away. dtt_app may only read this table.
 */
export const consoleSettings = pgTable(
  "console_settings",
  {
    id: smallint("id").primaryKey().default(1),
    maxAdmins: smallint("max_admins").notNull().default(2),
    maxSuperadmins: smallint("max_superadmins").notNull().default(2),
  },
  (t) => [
    check("console_settings_one_row", sql`${t.id} = 1`),
    check("console_settings_max_admins", sql`${t.maxAdmins} between 0 and 1000`),
    check("console_settings_max_superadmins", sql`${t.maxSuperadmins} between 1 and 1000`),
  ],
);

/** Console invite: set-password link for a new admin or superadmin. Token stored as hmac("invite", token); 24 h, single use. */
export const consoleInvites = pgTable("console_invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .unique("console_invites_user_unique")
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: bytea("token_hash").notNull().unique("console_invites_token_unique"),
  expiresAt: tz("expires_at").notNull(),
  createdBy: uuid("created_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  sentAt: tz("sent_at").notNull().defaultNow(),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/**
 * Email code a superadmin enters to create or promote a superadmin (D7). One live code per acting
 * account, bound to the session that asked for it, with the action stored here (`intent`), so the
 * request that confirms the code can't change the target. hmac("otp", userId, code); 10 min, 5 tries.
 */
export const consoleOtps = pgTable(
  "console_otps",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    codeHmac: bytea("code_hmac").notNull(),
    intent: jsonb("intent").notNull(),
    expiresAt: tz("expires_at").notNull(),
    tries: integer("tries").notNull().default(0),
    sentAt: tz("sent_at").notNull().defaultNow(),
    usedAt: tz("used_at"),
  },
  (t) => [check("console_otps_tries", sql`${t.tries} >= 0`)],
);

/** Salt for visitor hashes, one per UTC day (rotated, old ones dropped). */
export const dailySalts = pgTable("daily_salts", {
  day: date("day").primaryKey(),
  salt: bytea("salt").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/**
 * rate-limiter-flexible store (RateLimiterPostgres with `tableCreated: true`). Same columns as the
 * library's own CREATE TABLE: key varchar(255) primary key, points integer not null default 0, expire bigint.
 */
export const rateLimitsApp = pgTable(
  "rate_limits_app",
  {
    key: varchar("key", { length: 255 }).primaryKey(),
    points: integer("points").notNull().default(0),
    expire: bigint("expire", { mode: "number" }),
  },
  (t) => [index("rate_limits_app_expire_idx").on(t.expire)],
);

/**
 * Addresses Resend reported as undeliverable (hard bounce) or that marked our email as spam, from the
 * signed Resend webhook (src/app/api/webhooks/resend/route.ts). The email worker skips them, and the
 * owner console shows "Email bounced" on the account.
 */
export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    email: citext("email").primaryKey(),
    reason: text("reason").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("email_suppressions_reason_check", sql`${t.reason} in ('bounce', 'complaint', 'manual')`),
    check("email_suppressions_email_check", sql`length(${t.email}) <= 254`),
  ],
);

/** Webhook deliveries already processed, by svix-id (Resend retries keep the id). Pruned after 30 days. */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    receivedAt: tz("received_at").notNull().defaultNow(),
  },
  (t) => [index("webhook_events_received_idx").on(t.receivedAt), check("webhook_events_id_check", sql`length(${t.id}) <= 255`)],
);

/**
 * Resend sending quota reached (429 daily_quota_exceeded / monthly_quota_exceeded). While a row's
 * paused_until is ahead, the email worker defers every email to that time instead of calling Resend.
 */
export const emailQuota = pgTable(
  "email_quota",
  {
    scope: text("scope").primaryKey(),
    pausedUntil: tz("paused_until").notNull(),
    pausedAt: tz("paused_at").notNull().defaultNow(),
    alertedAt: tz("alerted_at"),
  },
  (t) => [check("email_quota_scope_check", sql`${t.scope} in ('daily', 'monthly')`)],
);

/** Global failure circuits (sign-in, sign-up): Turnstile forced for everyone until a time. */
export const securityState = pgTable("security_state", {
  key: text("key").primaryKey(),
  turnstileForcedUntil: tz("turnstile_forced_until"),
  lastAlertAt: tz("last_alert_at"),
  updatedAt: tz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
