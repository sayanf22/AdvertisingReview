import { eq } from "drizzle-orm";
import { withSystem } from "../db/context";
import { users } from "../db/schema";
import { queueEmail } from "../email/queue";
import { quotaState } from "../email/quota";
import { isSuppressed } from "../email/webhook";
import { LIMITS } from "../limits";
import { log } from "../log";
import { limiter } from "../ratelimit";

/**
 * How a Gaadi Hatao alert reaches the car owner (sec doc 6b, plan.md D28): an email to the account's
 * sign-in address, through the same encrypted pg-boss queue and Resend worker as every other email
 * (quota pause, send-rate cap, bounce suppression). The visitor never sees that address.
 *
 * Alerts share Resend's daily quota (free plan: 100 a day) with approval codes and reset links, so at
 * most LIMITS.gaadiHatao.emailsPerDay alert emails go out a day across all cars, and the worker drops
 * an alert email that waited longer than LIMITS.gaadiHatao.emailMaxAgeSeconds. Not delivered (false):
 * the address bounced or complained, the quota is paused for longer than that, or the budget is used.
 */

export type Alert = { profileId: string; userId: string; qrId: string; message: string; plate: string };

export interface AlertDelivery {
  readonly name: string;
  /** True when the alert is on its way to the owner (for email: queued for the worker). */
  deliver(alert: Alert): Promise<boolean>;
}

/** All alert emails together, per day (one shared key). */
export const ALERT_EMAIL_BUDGET_KEY = "all";
export const alertEmailBudget = () => limiter("alert_email_day", LIMITS.gaadiHatao.emailsPerDay);

const email: AlertDelivery = {
  name: "email",
  async deliver(alert) {
    const [owner] = await withSystem((tx) => tx.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, alert.userId)));
    if (!owner) return false;
    // Resend reported this address as bounced or spam: the worker would skip it, so don't spend the budget.
    if (await isSuppressed(owner.email)) return false;
    // Resend quota used up for longer than an alert stays useful: the worker would drop it at the reset.
    const { pause } = await quotaState();
    if (pause && pause.until.getTime() - Date.now() > LIMITS.gaadiHatao.emailMaxAgeSeconds * 1000) return false;
    const budget = await alertEmailBudget().consume(ALERT_EMAIL_BUDGET_KEY);
    if (!budget.allowed) {
      log.warn("alert email not sent: daily alert email budget used", { retryAfter: budget.retryAfter });
      return false;
    }
    await queueEmail("vehicle_alert", owner.email, { message: alert.message, plate: alert.plate, at: new Date().toISOString(), name: owner.name });
    return true;
  },
};

export function alertDelivery(): AlertDelivery {
  return email;
}
