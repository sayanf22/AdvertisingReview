import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { withSystem } from "./db/context";
import { securityState, users } from "./db/schema";
import { sendEmailLater } from "./email/queue";
import { LIMITS } from "./limits";
import { log } from "./log";
import { limiter } from "./ratelimit";

/**
 * Global failure circuits (plan section 9 "global" rows). Each counts events across all clients; when
 * the hourly threshold is passed, Turnstile is required for everyone on that endpoint for
 * LIMITS.circuits.forceSeconds, and the owner gets one email per circuit per hour.
 *
 * - sign_in: wrong user passwords (500/h)
 * - card_code: wrong card codes (200/h)
 * - signup: sign-up requests (100/h)
 */

export type Circuit = "sign_in" | "card_code" | "signup";

const RULES = {
  sign_in: LIMITS.signIn.globalWrongPerHour,
  card_code: LIMITS.cardCode.globalWrongPerHour,
  signup: LIMITS.signup.globalPerHour,
} as const;

const GLOBAL_KEY = "global";

/** Counts one event; trips the circuit when the hourly threshold is passed. */
export async function countCircuit(circuit: Circuit): Promise<void> {
  const result = await limiter(`circuit_${circuit}`, RULES[circuit]).consume(GLOBAL_KEY);
  if (!result.allowed) await trip(circuit);
}

/** True while Turnstile is forced for everyone on this circuit. */
export async function circuitForced(circuit: Circuit): Promise<boolean> {
  const rows = await withSystem((tx) =>
    tx
      .select({ until: securityState.turnstileForcedUntil })
      .from(securityState)
      .where(and(eq(securityState.key, circuit), gt(securityState.turnstileForcedUntil, sql`now()`))),
  );
  return rows.length > 0;
}

async function trip(circuit: Circuit) {
  const forceFor = `${LIMITS.circuits.forceSeconds} seconds`;
  const alertEvery = `${LIMITS.circuits.alertEverySeconds} seconds`;
  const owners = await withSystem(async (tx) => {
    await tx
      .insert(securityState)
      .values({ key: circuit, turnstileForcedUntil: sql`now() + ${forceFor}::interval` })
      .onConflictDoUpdate({ target: securityState.key, set: { turnstileForcedUntil: sql`now() + ${forceFor}::interval` } });
    // At most one alert per circuit per period: only the request that moves last_alert_at sends it.
    const claimed = await tx
      .update(securityState)
      .set({ lastAlertAt: sql`now()` })
      .where(
        and(
          eq(securityState.key, circuit),
          or(isNull(securityState.lastAlertAt), lt(securityState.lastAlertAt, sql`now() - ${alertEvery}::interval`)),
        ),
      )
      .returning({ key: securityState.key });
    if (claimed.length === 0) return [];
    return tx
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.role, "owner"), eq(users.status, "approved")));
  });
  if (owners.length === 0) return;
  log.warn("failure circuit tripped", { circuit });
  for (const owner of owners) sendEmailLater("owner_circuit", owner.email, { circuit });
}
