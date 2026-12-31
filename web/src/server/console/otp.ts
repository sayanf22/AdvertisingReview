import { eq } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit";
import { normalizeEmail } from "../auth/email";
import { hmac, randomDigits, safeEqual } from "../crypto";
import { withOwner } from "../db/context";
import { consoleOtps } from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";
import {
  CONSOLE_TEXT,
  demoteInTx,
  disableInTx,
  emailTaken,
  guardedConsoleWrite,
  inviteInTx,
  isActiveAdmin,
  promoteInTx,
  removeInTx,
  sendChangeNotice,
  sendInviteMail,
  superadminSeatsFull,
  targetedChangeRefusal,
  type ChangeNotice,
  type ConsoleFail,
  type InviteMail,
} from "./accounts";

/**
 * Adding or promoting a superadmin, and disabling, removing or demoting another superadmin, need a
 * 6-digit code emailed to the acting superadmin (console accounts D7). No password step-up on these:
 * the email code is the proof (with email + password sign-in, the step-up password is the sign-in one).
 *
 * - start stores the action (`intent`) on the server with the code, bound to the session that asked;
 *   confirm only takes the code, so the target can't change after the code was sent.
 * - The code is stored as hmac("otp", userId, code); 10 minutes, 5 wrong tries, single use. One live
 *   code per superadmin: a new start replaces the old one. Sends 60 s apart and 5 an hour.
 * - Confirm locks the row (FOR UPDATE); a wrong code commits tries + 1, the 5th kills it. The right code
 *   is marked used and the action runs in the same transaction.
 */

export type OtpActor = { ownerId: string; ip: string; sessionId: string; email: string };

const intentSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("invite"), name: z.string().min(1).max(120), email: z.string().min(3).max(254) }),
  z.strictObject({ kind: z.literal("promote"), userId: z.uuid() }),
  z.strictObject({ kind: z.literal("disable"), userId: z.uuid() }),
  z.strictObject({ kind: z.literal("remove"), userId: z.uuid() }),
  z.strictObject({ kind: z.literal("demote"), userId: z.uuid() }),
]);
export type SuperadminIntent = z.infer<typeof intentSchema>;

export const OTP_TEXT = {
  waitSend: "Please wait a moment before asking for another code.",
  sendHour: "You've asked for 5 codes in the last hour. Try again later.",
  invalid: "This code has expired or was already used. Ask for a new one.",
  dead: "Too many wrong tries. Ask for a new code.",
  wrong: (left: number) => `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.`,
} as const;

const sendHour = () => limiter("console_otp_send", LIMITS.console.otpSendPerHour);
export const otpConfirmIp = () => limiter("console_otp_confirm_ip", LIMITS.console.otpConfirmPerIp);

export type StartResult = { kind: "ok"; expiresIn: number; resendIn: number } | ConsoleFail;

/** Checks the action, then emails a new code to the acting superadmin. */
export async function startSuperadmin(actor: OtpActor, intent: SuperadminIntent): Promise<StartResult> {
  const stored: SuperadminIntent =
    intent.kind === "invite" ? { kind: "invite", name: intent.name.trim(), email: normalizeEmail(intent.email) } : intent;
  const every = LIMITS.console.otpResendEverySeconds;

  const precheck = await withOwner(async (tx): Promise<ConsoleFail | null> => {
    if (stored.kind === "disable" || stored.kind === "remove" || stored.kind === "demote") {
      const refusal = await targetedChangeRefusal(tx, actor, stored.kind, stored.userId);
      if (refusal) return refusal;
    } else {
      if (stored.kind === "promote" && !(await isActiveAdmin(tx, stored.userId))) return { kind: "not_found" };
      if (stored.kind === "invite" && (await emailTaken(tx, stored.email))) return { kind: "conflict", code: "email_taken", error: CONSOLE_TEXT.email_taken };
      if (await superadminSeatsFull(tx)) return { kind: "conflict", code: "superadmin_limit", error: CONSOLE_TEXT.superadmin_limit };
    }
    const [current] = await tx.select({ sentAt: consoleOtps.sentAt }).from(consoleOtps).where(eq(consoleOtps.userId, actor.ownerId));
    if (current) {
      const since = (Date.now() - current.sentAt.getTime()) / 1000;
      if (since < every) return { kind: "wait", error: OTP_TEXT.waitSend, waitFor: Math.ceil(every - since) };
    }
    return null;
  });
  if (precheck) return precheck;
  const hour = await sendHour().consume(actor.ownerId);
  if (!hour.allowed) return { kind: "wait", error: OTP_TEXT.sendHour, waitFor: hour.retryAfter };

  const done = await withOwner(async (tx): Promise<{ result: StartResult; code?: string }> => {
    const [current] = await tx.select().from(consoleOtps).where(eq(consoleOtps.userId, actor.ownerId)).for("update");
    // Re-checked under the lock, so two clicks can't both send.
    if (current && Date.now() - current.sentAt.getTime() < every * 1000) {
      return { result: { kind: "wait", error: OTP_TEXT.waitSend, waitFor: every } };
    }
    const code = randomDigits(6);
    const values = {
      sessionId: actor.sessionId,
      codeHmac: hmac("otp", actor.ownerId, code),
      intent: stored,
      expiresAt: new Date(Date.now() + LIMITS.console.otpSeconds * 1000),
      tries: 0,
      sentAt: new Date(),
      usedAt: null,
    };
    await tx.insert(consoleOtps).values({ userId: actor.ownerId, ...values }).onConflictDoUpdate({ target: consoleOtps.userId, set: values });
    await audit(tx, {
      actorId: actor.ownerId,
      action: "console.otp_sent",
      target: `user:${stored.kind === "invite" ? actor.ownerId : stored.userId}`,
      ip: actor.ip,
      meta: { action: stored.kind },
    });
    return { result: { kind: "ok", expiresIn: LIMITS.console.otpSeconds, resendIn: every }, code };
  });
  if (done.code) {
    sendEmailLater("console_otp", actor.email, {
      code: done.code,
      minutes: Math.round(LIMITS.console.otpSeconds / 60),
      action: stored.kind,
    });
  }
  return done.result;
}

export type ConfirmResult =
  | { kind: "ok"; action: SuperadminIntent["kind"]; userId: string }
  | { kind: "code"; code: "otp_invalid" | "otp_dead" | "otp_wrong"; error: string; triesLeft?: number }
  | ConsoleFail;

/** Checks the code and, when it is right, runs the stored action in the same transaction. */
export async function confirmSuperadmin(actor: OtpActor, codeInput: string): Promise<ConfirmResult> {
  const digits = codeInput.replace(/\D/g, "");
  const done = await guardedConsoleWrite(() =>
    withOwner(async (tx): Promise<{ result: ConfirmResult; mail?: InviteMail; notice?: ChangeNotice }> => {
      const [otp] = await tx.select().from(consoleOtps).where(eq(consoleOtps.userId, actor.ownerId)).for("update");
      if (!otp || otp.usedAt || otp.expiresAt.getTime() <= Date.now() || otp.sessionId !== actor.sessionId) {
        return { result: { kind: "code", code: "otp_invalid", error: OTP_TEXT.invalid } };
      }
      const tries = LIMITS.console.otpTries;
      if (otp.tries >= tries) return { result: { kind: "code", code: "otp_dead", error: OTP_TEXT.dead } };
      const match = digits.length === 6 && safeEqual(hmac("otp", actor.ownerId, digits), otp.codeHmac);
      if (!match) {
        const used = otp.tries + 1;
        await tx.update(consoleOtps).set({ tries: used }).where(eq(consoleOtps.userId, actor.ownerId));
        return used >= tries
          ? { result: { kind: "code", code: "otp_dead", error: OTP_TEXT.dead } }
          : { result: { kind: "code", code: "otp_wrong", error: OTP_TEXT.wrong(tries - used), triesLeft: tries - used } };
      }
      const parsed = intentSchema.safeParse(otp.intent);
      await tx.update(consoleOtps).set({ usedAt: new Date() }).where(eq(consoleOtps.userId, actor.ownerId));
      if (!parsed.success) return { result: { kind: "code", code: "otp_invalid", error: OTP_TEXT.invalid } };
      const intent = parsed.data;
      if (intent.kind === "disable" || intent.kind === "remove" || intent.kind === "demote") {
        const run = { disable: disableInTx, remove: removeInTx, demote: demoteInTx }[intent.kind];
        const changed = await run(tx, actor, intent.userId, { viaCode: true });
        if (changed.kind !== "ok") return { result: changed };
        return { result: { kind: "ok", action: intent.kind, userId: intent.userId }, notice: changed.notice };
      }
      if (intent.kind === "promote") {
        const promoted = await promoteInTx(tx, actor, intent.userId);
        if (promoted.kind !== "ok") return { result: promoted };
        return { result: { kind: "ok", action: "promote", userId: intent.userId } };
      }
      const invited = await inviteInTx(tx, actor, { name: intent.name, email: intent.email, role: "superadmin" });
      if (invited.kind !== "ok") return { result: invited };
      return { result: { kind: "ok", action: "invite", userId: invited.userId }, mail: invited.mail };
    }),
  );
  if (!("result" in done)) return done;
  if (done.mail) sendInviteMail(done.mail);
  sendChangeNotice(done.notice);
  return done.result;
}
