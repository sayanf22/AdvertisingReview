import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { OWNER_BASE } from "@/lib/brand";
import { audit } from "../audit";
import { hashPassword } from "../auth/argon2";
import { consoleRoleOf, type ConsoleRole } from "../auth/console-roles";
import { normalizeEmail } from "../auth/email";
import { HIBP_UNAVAILABLE, passwordRejection } from "../auth/password-policy";
import { config } from "../config";
import { hmac, randomToken } from "../crypto";
import { withOwner, withSystem, type Tx } from "../db/context";
import { consoleCapError, isUniqueViolation, type ConsoleCapError } from "../db/errors";
import {
  accounts,
  consoleInvites,
  consoleOtps,
  consoleSettings,
  emailSuppressions,
  ownerStepUps,
  passkeys,
  sessions,
  totpLastStep,
  twoFactors,
  users,
  verifications,
} from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";

/**
 * Console accounts (console accounts D5, D6): a superadmin adds admins by invite, resends or cancels
 * the invite, disables, enables, removes and demotes console accounts. Superadmins are added or
 * promoted only through the email code in ./otp.ts, which calls `inviteInTx` and `promoteInTx`.
 *
 * - The seat caps (2 admins, 2 superadmins, always one approved superadmin) are enforced by the
 *   database trigger console_seat_guard (drizzle/0013); its error becomes a 409 with a code.
 * - Target ids come from the URL and must be console rows (role owner or staff); shop users and
 *   unknown ids are 404. The actor comes from the session.
 * - Every change and its audit row are one transaction; emails are queued after the commit.
 * - Invite links hold a 32-byte random token; only hmac("invite", token) is stored. 24 hours, single
 *   use, and accepting it creates no session.
 */

export type Actor = { ownerId: string; ip: string };
export type ConsoleCode = ConsoleCapError | "email_taken" | "state";
export type ConsoleFail =
  | { kind: "not_found" }
  | { kind: "conflict"; code: ConsoleCode; error: string }
  | { kind: "wait"; error: string; waitFor: number }
  | { kind: "otp_required"; error: string };

export const CONSOLE_TEXT = {
  admin_limit: "You already have 2 admins. Remove one first.",
  superadmin_limit: "There are already 2 superadmins.",
  last_superadmin: "There must always be at least one superadmin.",
  email_taken: "This email already has an account.",
  notInvited: "This account has no open invite.",
  notActive: "Only an active account can be disabled.",
  notDisabled: "Only a disabled account can be enabled.",
  notSuperadmin: "Only a superadmin can be made an admin.",
  notAdmin: "Only an active admin can be made a superadmin.",
  otpRequired: "Changing another superadmin needs a code emailed to you.",
  noCodeNeeded: "Only changes to another superadmin need an email code.",
  waitResend: "Please wait a moment before sending another link.",
  resendDay: "This account has had 5 new invite links today. Try again tomorrow.",
  inviteInvalid: "This invite link is invalid or has expired. Ask a superadmin for a new one.",
} as const;

export const REMOVED_NAME = "Removed account";
export const removedEmail = (userId: string) => `removed-${userId}@removed.invalid`;

const SEAT_STATUSES = ["approved", "pending", "suspended"] as const;
const CONSOLE_ROLES = ["owner", "staff"] as const;
const dbRoleOf = (role: ConsoleRole) => (role === "superadmin" ? "owner" : "staff");

const conflict = (code: ConsoleCode, error: string): ConsoleFail => ({ kind: "conflict", code, error });
const capFail = (cap: ConsoleCapError): ConsoleFail => conflict(cap, CONSOLE_TEXT[cap]);

/** Runs a console write; a seat-cap refusal or a duplicate email becomes a 409 instead of an error. */
export async function guardedConsoleWrite<T>(fn: () => Promise<T>): Promise<T | ConsoleFail> {
  try {
    return await fn();
  } catch (error) {
    const cap = consoleCapError(error);
    if (cap) return capFail(cap);
    if (isUniqueViolation(error, "users_email_unique")) return conflict("email_taken", CONSOLE_TEXT.email_taken);
    throw error;
  }
}

/** A console account (superadmin or admin), locked for this transaction; null for unknown ids and shop users. */
async function lockConsoleUser(tx: Tx, id: string) {
  const [user] = await tx
    .select()
    .from(users)
    .where(and(eq(users.id, id), inArray(users.role, [...CONSOLE_ROLES])))
    .for("update");
  return user && user.status !== "rejected" ? user : null;
}

/* ------------------------------------------------------------------------------------------------ */
/* List                                                                                               */
/* ------------------------------------------------------------------------------------------------ */

export type ConsoleAccountRow = {
  id: string;
  name: string;
  email: string;
  role: ConsoleRole;
  state: "active" | "invited" | "disabled";
  inviteExpiresAt: string | null;
  createdAt: string;
  you: boolean;
};
export type Seats = { used: number; max: number };
export type ConsoleAccountList = { accounts: ConsoleAccountRow[]; seats: { admins: Seats; superadmins: Seats } };

/** Every console account holding a seat (removed ones are hidden), superadmins first, and the seat counts. */
export async function listConsoleAccounts(actorId: string): Promise<ConsoleAccountList> {
  return withOwner(async (tx) => {
    const rows = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        status: users.status,
        createdAt: users.createdAt,
        inviteExpiresAt: consoleInvites.expiresAt,
      })
      .from(users)
      .leftJoin(consoleInvites, eq(consoleInvites.userId, users.id))
      .where(and(inArray(users.role, [...CONSOLE_ROLES]), inArray(users.status, [...SEAT_STATUSES])))
      .orderBy(asc(users.role), asc(users.createdAt));
    const [caps] = await tx.select().from(consoleSettings).where(eq(consoleSettings.id, 1));
    const used = (role: "owner" | "staff") => rows.filter((r) => r.role === role).length;
    return {
      accounts: rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        role: consoleRoleOf(r.role)!,
        state: r.status === "pending" ? "invited" : r.status === "suspended" ? "disabled" : "active",
        inviteExpiresAt: r.status === "pending" && r.inviteExpiresAt ? r.inviteExpiresAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
        you: r.id === actorId,
      })),
      seats: {
        admins: { used: used("staff"), max: caps?.maxAdmins ?? 0 },
        superadmins: { used: used("owner"), max: caps?.maxSuperadmins ?? 0 },
      },
    };
  });
}

/** Superadmin seats in use and the cap, for a check before an email code is sent (the trigger decides). */
export async function superadminSeatsFull(tx: Tx): Promise<boolean> {
  const [caps] = await tx.select().from(consoleSettings).where(eq(consoleSettings.id, 1));
  const [row] = await tx
    .select({ n: count() })
    .from(users)
    .where(and(eq(users.role, "owner"), inArray(users.status, [...SEAT_STATUSES])));
  return (row?.n ?? 0) >= (caps?.maxSuperadmins ?? 0);
}

/* ------------------------------------------------------------------------------------------------ */
/* Invite                                                                                             */
/* ------------------------------------------------------------------------------------------------ */

export type InviteInput = { name: string; email: string; role: ConsoleRole };
export type InviteMail = { to: string; url: string; role: ConsoleRole };

const inviteUrl = (token: string) => `${config().APP_URL}${OWNER_BASE}/accept-invite?token=${encodeURIComponent(token)}`;

/** A fresh invite token; the row keeps only its keyed hash. */
function newInviteToken() {
  const token = randomToken(32);
  return {
    token,
    values: {
      tokenHash: hmac("invite", token),
      expiresAt: new Date(Date.now() + LIMITS.console.inviteLinkSeconds * 1000),
      sentAt: new Date(),
    },
  };
}

export function sendInviteMail(mail: InviteMail) {
  sendEmailLater("console_invite", mail.to, {
    url: mail.url,
    role: mail.role,
    hours: Math.round(LIMITS.console.inviteLinkSeconds / 3600),
  });
}

/**
 * Inside a transaction: a pending console account (no credential) and its invite. The seat trigger
 * and the unique email throw; callers run this through `guardedConsoleWrite`.
 */
export async function inviteInTx(
  tx: Tx,
  actor: Actor,
  input: InviteInput,
): Promise<{ kind: "ok"; userId: string; mail: InviteMail } | ConsoleFail> {
  const email = normalizeEmail(input.email);
  const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (taken) return conflict("email_taken", CONSOLE_TEXT.email_taken);
  const [row] = await tx
    .insert(users)
    .values({ name: input.name.trim(), email, emailVerified: false, role: dbRoleOf(input.role), status: "pending" })
    .returning({ id: users.id });
  const userId = row!.id;
  const { token, values } = newInviteToken();
  await tx.insert(consoleInvites).values({ userId, createdBy: actor.ownerId, ...values });
  await audit(tx, {
    actorId: actor.ownerId,
    action: input.role === "superadmin" ? "console.superadmin_invite" : "console.admin_invite",
    target: `user:${userId}`,
    ip: actor.ip,
    meta: { role: input.role },
  });
  return { kind: "ok", userId, mail: { to: email, url: inviteUrl(token), role: input.role } };
}

/** Adds an admin (superadmin + step-up): pending account + invite email. */
export async function inviteAdmin(actor: Actor, input: { name: string; email: string }) {
  const result = await guardedConsoleWrite(() => withOwner((tx) => inviteInTx(tx, actor, { ...input, role: "admin" })));
  if (result.kind !== "ok") return result;
  sendInviteMail(result.mail);
  return { kind: "ok" as const, userId: result.userId };
}

const resendDay = () => limiter("console_invite_resend_day", LIMITS.console.inviteResendPerDay);

/** A new invite link for an invited account; the old link stops working. Once a minute, 5 a day. */
export async function resendInvite(actor: Actor, userId: string): Promise<{ kind: "ok" } | ConsoleFail> {
  const every = LIMITS.console.inviteResendEverySeconds;
  const check = await withOwner(async (tx) => {
    const [row] = await tx
      .select({ status: users.status, sentAt: consoleInvites.sentAt })
      .from(users)
      .leftJoin(consoleInvites, eq(consoleInvites.userId, users.id))
      .where(and(eq(users.id, userId), inArray(users.role, [...CONSOLE_ROLES])));
    return row ?? null;
  });
  if (!check || check.status === "rejected") return { kind: "not_found" };
  if (check.status !== "pending" || !check.sentAt) return conflict("state", CONSOLE_TEXT.notInvited);
  const since = (Date.now() - check.sentAt.getTime()) / 1000;
  if (since < every) return { kind: "wait", error: CONSOLE_TEXT.waitResend, waitFor: Math.ceil(every - since) };
  const day = await resendDay().consume(userId);
  if (!day.allowed) return { kind: "wait", error: CONSOLE_TEXT.resendDay, waitFor: day.retryAfter };

  const done = await withOwner(async (tx): Promise<{ result: { kind: "ok" } | ConsoleFail; mail?: InviteMail; inviteId?: string }> => {
    const user = await lockConsoleUser(tx, userId);
    if (!user) return { result: { kind: "not_found" } };
    const [invite] = await tx.select().from(consoleInvites).where(eq(consoleInvites.userId, userId)).for("update");
    if (user.status !== "pending" || !invite) return { result: conflict("state", CONSOLE_TEXT.notInvited) };
    // Re-checked under the lock, so two clicks can't both send.
    if (Date.now() - invite.sentAt.getTime() < every * 1000) return { result: { kind: "wait", error: CONSOLE_TEXT.waitResend, waitFor: every } };
    const { token, values } = newInviteToken();
    await tx.update(consoleInvites).set({ ...values, createdBy: actor.ownerId }).where(eq(consoleInvites.id, invite.id));
    const role = consoleRoleOf(user.role)!;
    await audit(tx, { actorId: actor.ownerId, action: "console.invite_resend", target: `user:${user.id}`, ip: actor.ip, meta: { role } });
    return { result: { kind: "ok" }, mail: { to: user.email, url: inviteUrl(token), role }, inviteId: invite.id };
  });
  if (done.mail) {
    // The new link gets its own 5 tries (the invite row, and so the counter key, stays the same).
    await inviteTries().delete(done.inviteId!);
    sendInviteMail(done.mail);
  }
  return done.result;
}

/** Cancels an open invite: the pending account and its invite are deleted, which frees the seat. */
export function cancelInvite(actor: Actor, userId: string): Promise<{ kind: "ok" } | ConsoleFail> {
  return withOwner(async (tx) => {
    const user = await lockConsoleUser(tx, userId);
    if (!user) return { kind: "not_found" };
    if (user.status !== "pending") return conflict("state", CONSOLE_TEXT.notInvited);
    // Cascades to the invite and any other row of this never-used account.
    await tx.delete(users).where(eq(users.id, user.id));
    await audit(tx, { actorId: actor.ownerId, action: "console.invite_cancel", target: `user:${user.id}`, ip: actor.ip, meta: { role: consoleRoleOf(user.role) } });
    return { kind: "ok" };
  });
}

/* ------------------------------------------------------------------------------------------------ */
/* Disable, enable, remove, demote, promote                                                           */
/* ------------------------------------------------------------------------------------------------ */

/* Disable, remove and Make admin on another superadmin need the email code in ./otp.ts (console accounts
 * D7, client decision 31 Dec 2026): the routes below answer 403 otp_required for that target, and the
 * code's confirm runs the same change with `viaCode`. Afterwards the account and every active superadmin
 * are emailed. Changes on admins, and on your own account, stay a password step-up. */

export type TargetedChange = "disable" | "remove" | "demote";
type Via = { viaCode?: boolean };
type ConsoleRow = NonNullable<Awaited<ReturnType<typeof lockConsoleUser>>>;

/** Is this account another superadmin (the case that needs the email code)? */
const otherSuperadmin = (actor: Actor, user: { id: string; role: string }) => user.role === "owner" && user.id !== actor.ownerId;

const needsCode = (actor: Actor, user: ConsoleRow, via: Via): ConsoleFail | null =>
  otherSuperadmin(actor, user) && !via.viaCode ? { kind: "otp_required", error: CONSOLE_TEXT.otpRequired } : null;

/** Who is told about a change to a superadmin, with what; sent by `sendChangeNotice` after the commit. */
export type ChangeNotice = { change: "disabled" | "removed" | "demoted"; by: string; at: string; targetName: string; targetEmail: string; others: string[] };

/** Inside the transaction, after the change: the notice for a change to another superadmin, else undefined. */
async function changeNotice(tx: Tx, actor: Actor, before: ConsoleRow, change: ChangeNotice["change"]): Promise<ChangeNotice | undefined> {
  if (!otherSuperadmin(actor, before)) return undefined;
  const [me] = await tx.select({ name: users.name }).from(users).where(eq(users.id, actor.ownerId));
  // Every active superadmin, the actor included (a stolen password shows up in the real owner's inbox).
  const others = await tx
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.role, "owner"), eq(users.status, "approved"), sql`${users.id} <> ${before.id}`));
  return {
    change,
    by: me?.name ?? "a superadmin",
    at: new Date().toISOString(),
    targetName: before.name,
    targetEmail: before.email,
    others: others.map((o) => o.email),
  };
}

export function sendChangeNotice(notice: ChangeNotice | undefined) {
  if (!notice) return;
  const { change, by, at } = notice;
  sendEmailLater("console_account_changed", notice.targetEmail, { change, by, at });
  for (const to of notice.others) sendEmailLater("console_account_changed", to, { change, by, at, target: notice.targetName });
}

type Changed<T> = (T & { kind: "ok"; notice?: ChangeNotice }) | ConsoleFail;

/** Inside a transaction: disables an active console account; every session of it ends with it. */
export async function disableInTx(tx: Tx, actor: Actor, userId: string, via: Via = {}): Promise<Changed<{ sessionsRevoked: number }>> {
  const user = await lockConsoleUser(tx, userId);
  if (!user) return { kind: "not_found" };
  const code = needsCode(actor, user, via);
  if (code) return code;
  if (user.status !== "approved") return conflict("state", CONSOLE_TEXT.notActive);
  await tx.update(users).set({ status: "suspended" }).where(eq(users.id, user.id));
  // Step-ups and email codes go with the sessions (foreign keys cascade).
  const revoked = await tx.delete(sessions).where(eq(sessions.userId, user.id)).returning({ id: sessions.id });
  await audit(tx, {
    actorId: actor.ownerId,
    action: "console.disable",
    target: `user:${user.id}`,
    ip: actor.ip,
    meta: { role: consoleRoleOf(user.role), sessionsRevoked: revoked.length, ...(via.viaCode ? { confirmedByEmail: true } : {}) },
  });
  return { kind: "ok", sessionsRevoked: revoked.length, notice: await changeNotice(tx, actor, user, "disabled") };
}

/** Disables an active console account (superadmin + step-up; another superadmin needs the email code). */
export async function disableAccount(actor: Actor, userId: string): Promise<{ kind: "ok"; sessionsRevoked: number } | ConsoleFail> {
  const result = await guardedConsoleWrite(() => withOwner((tx) => disableInTx(tx, actor, userId)));
  if (result.kind !== "ok") return result;
  sendChangeNotice(result.notice);
  return { kind: "ok", sessionsRevoked: result.sessionsRevoked };
}

/** Enables a disabled console account again; it signs in with its old password. */
export function enableAccount(actor: Actor, userId: string): Promise<{ kind: "ok" } | ConsoleFail> {
  return guardedConsoleWrite(() =>
    withOwner(async (tx) => {
      const user = await lockConsoleUser(tx, userId);
      if (!user) return { kind: "not_found" } as const;
      if (user.status !== "suspended") return conflict("state", CONSOLE_TEXT.notDisabled);
      await tx.update(users).set({ status: "approved" }).where(eq(users.id, user.id));
      await audit(tx, { actorId: actor.ownerId, action: "console.enable", target: `user:${user.id}`, ip: actor.ip, meta: { role: consoleRoleOf(user.role) } });
      return { kind: "ok" as const };
    }),
  );
}

/**
 * Inside a transaction: removes a console account for good, like an erase: the row stays (the audit log
 * refers to it) but is anonymised and holds no seat; its password, sessions, passkeys, old two-factor
 * rows, step-ups, invite, email code and reset links are deleted. The email is free for a new invite.
 */
export async function removeInTx(tx: Tx, actor: Actor, userId: string, via: Via = {}): Promise<Changed<object>> {
  const user = await lockConsoleUser(tx, userId);
  if (!user) return { kind: "not_found" };
  const code = needsCode(actor, user, via);
  if (code) return code;
  const revoked = await tx.delete(sessions).where(eq(sessions.userId, user.id)).returning({ id: sessions.id });
  await tx.delete(ownerStepUps).where(eq(ownerStepUps.userId, user.id));
  await tx.delete(consoleOtps).where(eq(consoleOtps.userId, user.id));
  await tx.delete(consoleInvites).where(eq(consoleInvites.userId, user.id));
  await tx.delete(accounts).where(eq(accounts.userId, user.id));
  await tx.delete(passkeys).where(eq(passkeys.userId, user.id));
  await tx.delete(twoFactors).where(eq(twoFactors.userId, user.id));
  await tx.delete(totpLastStep).where(eq(totpLastStep.userId, user.id));
  // Better Auth keeps password reset links with the user id as the value.
  await tx.delete(verifications).where(eq(verifications.value, user.id));
  await tx.delete(emailSuppressions).where(eq(emailSuppressions.email, user.email));
  await tx
    .update(users)
    .set({
      name: REMOVED_NAME,
      email: removedEmail(user.id),
      phone: null,
      image: null,
      status: "rejected",
      twoFactorEnabled: false,
      erasedAt: sql`now()`,
    })
    .where(eq(users.id, user.id));
  await audit(tx, {
    actorId: actor.ownerId,
    action: "console.remove",
    target: `user:${user.id}`,
    ip: actor.ip,
    meta: { role: consoleRoleOf(user.role), sessionsRevoked: revoked.length, ...(via.viaCode ? { confirmedByEmail: true } : {}) },
  });
  // `user` still holds the name and email from before the anonymisation.
  return { kind: "ok", notice: await changeNotice(tx, actor, user, "removed") };
}

/** Removes a console account (superadmin + step-up; another superadmin needs the email code). */
export async function removeAccount(actor: Actor, userId: string): Promise<{ kind: "ok" } | ConsoleFail> {
  const result = await guardedConsoleWrite(() => withOwner((tx) => removeInTx(tx, actor, userId)));
  if (result.kind !== "ok") return result;
  sendChangeNotice(result.notice);
  return { kind: "ok" };
}

/** Inside a transaction: makes a superadmin an admin. Its sessions stay; the role is read again on every request. */
export async function demoteInTx(tx: Tx, actor: Actor, userId: string, via: Via = {}): Promise<Changed<object>> {
  const user = await lockConsoleUser(tx, userId);
  if (!user) return { kind: "not_found" };
  const code = needsCode(actor, user, via);
  if (code) return code;
  if (user.role !== "owner") return conflict("state", CONSOLE_TEXT.notSuperadmin);
  await tx.update(users).set({ role: "staff" }).where(eq(users.id, user.id));
  await audit(tx, {
    actorId: actor.ownerId,
    action: "console.demote",
    target: `user:${user.id}`,
    ip: actor.ip,
    meta: { from: "superadmin", to: "admin", ...(via.viaCode ? { confirmedByEmail: true } : {}) },
  });
  return { kind: "ok", notice: await changeNotice(tx, actor, user, "demoted") };
}

/** Makes a superadmin an admin (superadmin + step-up; another superadmin needs the email code, so only yourself here). */
export async function demoteAccount(actor: Actor, userId: string): Promise<{ kind: "ok" } | ConsoleFail> {
  const result = await guardedConsoleWrite(() => withOwner((tx) => demoteInTx(tx, actor, userId)));
  if (result.kind !== "ok") return result;
  sendChangeNotice(result.notice);
  return { kind: "ok" };
}
/** Inside the email-code transaction (./otp.ts): an active admin becomes a superadmin. */
export async function promoteInTx(tx: Tx, actor: Actor, userId: string): Promise<{ kind: "ok" } | ConsoleFail> {
  const user = await lockConsoleUser(tx, userId);
  if (!user) return { kind: "not_found" };
  if (user.role !== "staff" || user.status !== "approved") return conflict("state", CONSOLE_TEXT.notAdmin);
  await tx.update(users).set({ role: "owner" }).where(eq(users.id, user.id));
  await audit(tx, { actorId: actor.ownerId, action: "console.promote", target: `user:${user.id}`, ip: actor.ip, meta: { from: "admin", to: "superadmin" } });
  return { kind: "ok" };
}

/**
 * For ./otp.ts, before a code is sent: the target of disable, remove or demote must be another
 * superadmin (an active one for disable). Re-checked under the lock when the code is confirmed.
 */
export async function targetedChangeRefusal(tx: Tx, actor: Actor, change: TargetedChange, userId: string): Promise<ConsoleFail | null> {
  const [user] = await tx
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(and(eq(users.id, userId), inArray(users.role, [...CONSOLE_ROLES]), inArray(users.status, [...SEAT_STATUSES])));
  if (!user) return { kind: "not_found" };
  if (!otherSuperadmin(actor, user)) return conflict("state", CONSOLE_TEXT.noCodeNeeded);
  if (change === "disable" && user.status !== "approved") return conflict("state", CONSOLE_TEXT.notActive);
  return null;
}

/** For ./otp.ts: is this an active admin (the promote target)? */
export async function isActiveAdmin(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.role, "staff"), eq(users.status, "approved")))
    .limit(1);
  return Boolean(row);
}

/** For ./otp.ts: does any account use this email? */
export async function emailTaken(tx: Tx, email: string): Promise<boolean> {
  const [row] = await tx.select({ id: users.id }).from(users).where(eq(users.email, normalizeEmail(email))).limit(1);
  return Boolean(row);
}

/* ------------------------------------------------------------------------------------------------ */
/* Accept invite (public, /ar-hq/accept-invite)                                                       */
/* ------------------------------------------------------------------------------------------------ */

export type InviteStatus = { kind: "ok"; email: string; name: string; role: ConsoleRole } | { kind: "invalid" };

/** The open, unexpired invite for this token with its pending console account, or null. */
async function findInvite(tx: Tx, token: string, lock: boolean) {
  const query = tx
    .select({
      inviteId: consoleInvites.id,
      expiresAt: consoleInvites.expiresAt,
      createdBy: consoleInvites.createdBy,
      userId: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      status: users.status,
    })
    .from(consoleInvites)
    .innerJoin(users, eq(users.id, consoleInvites.userId))
    .where(eq(consoleInvites.tokenHash, hmac("invite", token)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row || row.status !== "pending" || !consoleRoleOf(row.role) || row.expiresAt.getTime() <= Date.now()) return null;
  return row;
}

/** Unknown, used and expired tokens get the same answer. */
export async function inviteStatus(token: string): Promise<InviteStatus> {
  const row = await withSystem((tx) => findInvite(tx, token, false));
  if (!row) return { kind: "invalid" };
  return { kind: "ok", email: row.email, name: row.name, role: consoleRoleOf(row.role)! };
}

const inviteTries = () => limiter("console_invite_tries", LIMITS.console.inviteTriesPerToken);

export type AcceptResult = { kind: "ok" } | { kind: "invalid" } | { kind: "password"; error: string };

/**
 * Sets the password of an invited console account: the password policy (15-128 characters, breached
 * check), Argon2id, account approved and email verified, invite deleted. No session is created: the
 * person signs in with email and password next. 5 rejected passwords expire the link (Resend invite
 * sends a new one); a breached-password check outage is not counted.
 */
export async function acceptInvite(token: string, password: string, ip: string): Promise<AcceptResult> {
  const found = await withSystem((tx) => findInvite(tx, token, false));
  if (!found) return { kind: "invalid" };
  const problem = await passwordRejection(password, { email: found.email, name: found.name });
  // An outage of the breached-password check is not the person's fault and doesn't count as a try.
  if (problem && problem !== HIBP_UNAVAILABLE) {
    const tries = await inviteTries().consume(found.inviteId);
    if (!tries.allowed || tries.remaining === 0) {
      // Expired, not deleted: the account stays Invited and Resend invite sends a new link.
      await withSystem((tx) => tx.update(consoleInvites).set({ expiresAt: new Date() }).where(eq(consoleInvites.id, found.inviteId)));
    }
  }
  if (problem) return { kind: "password", error: problem };
  const passwordHash = await hashPassword(password);
  return withSystem(async (tx): Promise<AcceptResult> => {
    // Lock order users → console_invites, as in resend and cancel.
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, found.userId)).for("update");
    if (!user) return { kind: "invalid" };
    const row = await findInvite(tx, token, true);
    if (!row || row.inviteId !== found.inviteId) return { kind: "invalid" };
    await tx.delete(accounts).where(eq(accounts.userId, row.userId));
    await tx.insert(accounts).values({ accountId: row.userId, providerId: "credential", userId: row.userId, password: passwordHash });
    await tx
      .update(users)
      .set({ status: "approved", emailVerified: true, approvedAt: sql`now()`, approvedBy: row.createdBy })
      .where(eq(users.id, row.userId));
    await tx.delete(consoleInvites).where(eq(consoleInvites.id, row.inviteId));
    await audit(tx, {
      actorId: row.userId,
      action: "console.invite_accept",
      target: `user:${row.userId}`,
      ip,
      meta: { role: consoleRoleOf(row.role) },
    });
    return { kind: "ok" };
  });
}
