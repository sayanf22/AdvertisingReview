import { brand } from "@/lib/brand";
import { LIMITS } from "../limits";

/**
 * Transactional email texts (plain text + minimal HTML). Values are escaped in the HTML part.
 * The approval code and the reset link exist in plain text only inside these emails (plan section 4
 * step 4, section 6); they are never logged and never stored unencrypted in the job table.
 */

export type EmailData = {
  /** Approval: the 6-digit code for the first sign-in (plan section 4, step 4). */
  approval_code: { code: string; name?: string };
  /** Forgot password: the 1-hour single-use link. */
  reset_link: { url: string };
  password_changed: Record<string, never>;
  /** The owner's password was reset from an emailed link: when, which device, which network (never the full IP). */
  owner_password_changed: { time: string; device: string; ipHint: string };
  /** Card sign-up with an email that already has an account (plan section 4, step 3). */
  email_in_use: Record<string, never>;
  welcome: { name?: string };
  /** 5 wrong passwords in 15 minutes; factor "confirm": 10 wrong step-up passwords in the console in an hour. */
  account_locked: { minutes: number; factor?: "confirm" };
  owner_new_signup: { count?: number };
  owner_card_held: { cardId: string; reason: string };
  owner_circuit: { circuit: string };
  owner_new_device: { time: string; device: string; ipHint: string };
  /** Resend quota used up; sent once sending works again (the pause itself shows in the console). */
  owner_email_paused: { scope: "daily" | "monthly"; until: string };
  /** A car reached its daily alert email limit (LIMITS.gaadiHatao.emailsPerCarDay). */
  owner_car_alerts_capped: { plate: string; limit: number };
  /**
   * Gaadi Hatao alert to the car owner: one of the owner's own preset messages (visitors only pick an
   * index), the plate, and when it was sent (ISO). Dropped by the worker when older than
   * LIMITS.gaadiHatao.emailMaxAgeSeconds.
   */
  vehicle_alert: { message: string; plate: string; at: string; name?: string };
  /** A shop asked to delete its account (FEAT-004). No personal data: the owner opens the console. */
  owner_deletion_request: Record<string, never>;
  /** Sent to the old address after the owner erased the account. No personal data in it. */
  account_erased: Record<string, never>;
  /** A superadmin added a console account: the single-use set-password link (LIMITS.console.inviteLinkSeconds). */
  console_invite: { url: string; role: "admin" | "superadmin"; hours: number };
  /**
   * The email code a superadmin enters to add or promote a superadmin, or to disable, remove or demote
   * another superadmin; sent to that superadmin's own address.
   */
  console_otp: { code: string; minutes: number; action: "invite" | "promote" | "disable" | "remove" | "demote" };
  /**
   * A superadmin was disabled, removed or made an admin by another superadmin: sent to that account
   * (no `target`) and to every active superadmin (`target` = the account's name). `at` is ISO.
   */
  console_account_changed: { change: "disabled" | "removed" | "demoted"; by: string; at: string; target?: string };
};

export type EmailKind = keyof EmailData;
export const EMAIL_KINDS = [
  "approval_code",
  "reset_link",
  "password_changed",
  "owner_password_changed",
  "email_in_use",
  "welcome",
  "account_locked",
  "owner_new_signup",
  "owner_card_held",
  "owner_circuit",
  "owner_new_device",
  "owner_email_paused",
  "owner_car_alerts_capped",
  "vehicle_alert",
  "owner_deletion_request",
  "account_erased",
  "console_invite",
  "console_otp",
  "console_account_changed",
] as const satisfies readonly EmailKind[];

export type RenderedEmail = { subject: string; text: string; html: string };

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Paragraphs → text and HTML. `{{ }}` marks a value to emphasise (escaped in HTML). */
function compose(subject: string, paragraphs: string[]): RenderedEmail {
  const footer = `${brand.name} · ${brand.domain}`;
  const text = [...paragraphs, "", footer].join("\n\n").replace(/\{\{|\}\}/g, "");
  const body = paragraphs
    .map((p) => escapeHtml(p).replace(/\{\{(.+?)\}\}/g, '<strong style="font-size:20px;letter-spacing:2px">$1</strong>'))
    .map((p) => `<p style="margin:0 0 16px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#111">` +
    `<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:24px">` +
    `<p style="margin:0 0 20px;font-weight:bold;font-size:18px">${escapeHtml(brand.name)}</p>${body}` +
    `<p style="margin:24px 0 0;color:#666;font-size:12px">${escapeHtml(footer)}</p></div></body></html>`;
  return { subject, text, html };
}

const hello = (name?: string) => (name ? `Hi ${name},` : "Hi,");

/** "24 Dec, 2:05 pm" in India time (the shop's time zone). */
const indiaTime = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export function renderEmail<K extends EmailKind>(kind: K, data: EmailData[K]): RenderedEmail {
  const d = data as EmailData[EmailKind] & Record<string, unknown>;
  switch (kind) {
    case "approval_code": {
      const { code, name } = d as EmailData["approval_code"];
      return compose(`Your ${brand.name} account is approved`, [
        hello(name),
        `Your account is approved. Sign in and enter this code: {{${code}}}`,
        "The code works for 7 days.",
        "If you didn't sign up, ignore this email; nothing happens without your password.",
      ]);
    }
    case "reset_link": {
      const { url } = d as EmailData["reset_link"];
      return compose(`Reset your ${brand.name} password`, [
        hello(),
        "Someone asked to reset the password for this account. Open this link to choose a new one:",
        url,
        "The link works once and expires in 1 hour. If you didn't ask for it, ignore this email; your password stays the same.",
      ]);
    }
    case "password_changed":
      return compose(`Your ${brand.name} password was changed`, [
        hello(),
        "The password for your account was just changed, and every other device was signed out.",
        "If this wasn't you, reset your password now from the sign-in page and contact the shop.",
      ]);
    case "owner_password_changed": {
      const { time, device, ipHint } = d as EmailData["owner_password_changed"];
      return compose(`Your ${brand.name} console password was changed`, [
        hello(),
        "The password of your owner console account was just changed.",
        `Time: ${time}\nDevice: ${device}\nNetwork: ${ipHint}`,
        "Every other device was signed out. Sign in with your email and new password.",
        "If this wasn't you, secure your email account, then reset the password from the owner console sign-in page (Forgot password?).",
      ]);
    }
    case "email_in_use":
      return compose(`Someone used your email on ${brand.name}`, [
        hello(),
        "Someone tried to set up a card with your email. If it was you, sign in instead.",
        "If it wasn't you, you can ignore this email. Nothing on your account changed.",
      ]);
    case "welcome": {
      const { name } = d as EmailData["welcome"];
      return compose(`Welcome to ${brand.name}`, [
        hello(name),
        "Your card is now linked to your account. Choose your page type, build your page and publish it.",
        "From then on, every scan of your card opens your page.",
      ]);
    }
    case "account_locked": {
      const { minutes, factor } = d as EmailData["account_locked"];
      if (factor === "confirm") {
        return compose(`Confirming actions paused on your ${brand.name} account`, [
          hello(),
          `There were several wrong passwords when confirming an action in the owner console, so confirming actions is paused for ${minutes} minutes.`,
          "If this wasn't you, someone is signed in to your account: change your password and sign out everywhere on the Security page of the owner console.",
        ]);
      }
      return compose(`Sign-in paused on your ${brand.name} account`, [
        hello(),
        `There were several wrong passwords for your account, so sign-in is paused for ${minutes} minutes.`,
        "If this wasn't you, nothing is needed: your password was not accepted. If you forgot it, use Forgot password after the pause.",
      ]);
    }
    case "owner_new_signup": {
      const { count = 1 } = d as EmailData["owner_new_signup"];
      return compose(`${count} new sign-up waiting`, [
        `${count === 1 ? "1 new sign-up is" : `${count} new sign-ups are`} waiting for your approval in the owner console.`,
      ]);
    }
    case "owner_card_held": {
      const { cardId, reason } = d as EmailData["owner_card_held"];
      return compose("A card went On hold", [`Card ${cardId} is now On hold: ${reason}`, "Check it in the owner console before releasing it."]);
    }
    case "owner_circuit": {
      const { circuit } = d as EmailData["owner_circuit"];
      return compose("Unusual activity: extra checks switched on", [
        `There were many failed attempts on "${circuit}" in the last hour, so every visitor now has to pass the robot check for the next hour.`,
        "No action is needed unless this keeps happening.",
      ]);
    }
    case "owner_new_device": {
      const { time, device, ipHint } = d as EmailData["owner_new_device"];
      return compose("Owner console sign-in from a new device", [
        `Your owner account signed in from a device we haven't seen in 90 days.`,
        `Time: ${time}\nDevice: ${device}\nNetwork: ${ipHint}`,
        "If this wasn't you, sign out everywhere from the Security page and change your password.",
      ]);
    }
    case "owner_email_paused": {
      const { scope, until } = d as EmailData["owner_email_paused"];
      return compose("Emails were paused: Resend sending limit reached", [
        `The Resend ${scope} sending limit was reached, so emails (approval codes, reset links, alerts) waited instead of being dropped. They were due to go out again from ${until}.`,
        scope === "daily"
          ? "The free plan allows 100 emails a day. If this happens often, upgrade the Resend plan."
          : "The monthly limit was reached. Upgrade the Resend plan or turn on pay-as-you-go; until then emails try again every few hours.",
      ]);
    }
    case "owner_car_alerts_capped": {
      const { plate, limit } = d as EmailData["owner_car_alerts_capped"];
      return compose("A car reached its alert email limit", [
        `The car ${plate || "(no number plate)"} has had ${limit} alert emails today, so no more are sent for it until tomorrow (00:00 UTC).`,
        "If this looks like someone spamming the car, you can deactivate its card in the owner console.",
      ]);
    }
    case "vehicle_alert": {
      const { message, plate, at, name } = d as EmailData["vehicle_alert"];
      const p = plate.trim();
      return compose(`Gaadi Hatao alert for ${p || "your car"}`, [
        hello(name),
        `Someone at your car${p ? ` (${p})` : ""} sent this alert from your Gaadi Hatao page:`,
        `"${message}"`,
        `Sent at ${indiaTime(at)} (India time).`,
        `Alerts are the messages you set on your page, at most ${LIMITS.gaadiHatao.perQrDay.points} a day for this car. If they keep coming and you don't know why, contact the shop.`,
      ]);
    }
    case "owner_deletion_request":
      return compose("A shop asked to delete its account", [
        "A shop asked for its account and data to be deleted.",
        "Open Users in the owner console: the account shows Deletion requested. Check it, then use Erase account and data on its details page.",
      ]);
    case "account_erased":
      return compose(`Your ${brand.name} account was deleted`, [
        hello(),
        "As you asked, your account and its data were deleted. Your cards no longer open a page.",
        "Encrypted backups are deleted as they expire, within 90 days. If you didn't ask for this, contact the shop.",
      ]);
    case "console_invite": {
      const { url, role, hours } = d as EmailData["console_invite"];
      const label = role === "superadmin" ? "a superadmin" : "an admin";
      return compose(`You were added to the ${brand.name} owner console`, [
        hello(),
        `You were added as ${label} of the ${brand.name} owner console. Open this link to set your password:`,
        url,
        `The link works once and expires in ${hours} hours. Then sign in with this email and your password.`,
        "If you didn't expect this, ignore this email; nothing happens until a password is set.",
      ]);
    }
    case "console_otp": {
      const { code, minutes, action } = d as EmailData["console_otp"];
      const what = {
        invite: "add a new superadmin",
        promote: "make an admin a superadmin",
        disable: "disable another superadmin",
        remove: "remove another superadmin",
        demote: "make another superadmin an admin",
      }[action];
      return compose(`Your ${brand.name} console code`, [
        hello(),
        `To ${what} in the owner console, enter this code: {{${code}}}`,
        `The code works for ${minutes} minutes, once, on the device that asked for it.`,
        "If this wasn't you, someone is signed in to your account: change your password and sign out everywhere on the Security page.",
      ]);
    }
    case "console_account_changed": {
      const { change, by, at, target } = d as EmailData["console_account_changed"];
      const label = { disabled: "disabled", removed: "removed", demoted: "made an admin" }[change];
      const when = `${indiaTime(at)} (India time)`;
      if (target) {
        return compose(`A ${brand.name} console account was ${label}`, [
          hello(),
          `The owner console account of ${target} was ${label} by ${by} at ${when}.`,
          `If neither you nor ${by} did this, someone else knows that password: change your password and sign out everywhere on the Security page of the owner console.`,
        ]);
      }
      const next = {
        disabled: "You can't sign in until a superadmin enables it again.",
        removed: "You can no longer sign in to the owner console.",
        demoted: "You can still sign in, but you can no longer manage console accounts or read the audit log.",
      }[change];
      return compose(`Your ${brand.name} console account was ${label}`, [
        hello(),
        `Your owner console account was ${label} by ${by} at ${when}.`,
        next,
        `If you didn't expect this, talk to ${by}. If they didn't do it, someone else knows their password.`,
      ]);
    }
    default:
      throw new Error(`unknown email kind ${String(kind)}`);
  }
}
