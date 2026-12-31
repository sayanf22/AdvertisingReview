import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { inviteAdmin, listConsoleAccounts } from "@/server/console/accounts";
import { consoleRefusal } from "@/server/console/respond";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/response";

/**
 * Console accounts (superadmin only; console accounts D4-D6).
 *
 * GET  /api/owner/admins → {accounts: ConsoleAccountRow[], seats: {admins: {used, max}, superadmins: {used, max}}}
 * POST /api/owner/admins {name, email} (step-up): adds an admin. A pending account and a 24-hour
 *      single-use set-password link emailed to that address. → {ok, id}
 *   409  {code: "admin_limit" | "email_taken", error}
 */
export const GET = ownerRoute({ superadmin: true }, async (_req, _ctx, owner) => json(await listConsoleAccounts(owner.session.user.id)));

const body = z.strictObject({ name: z.string().trim().min(1).max(120), email: z.email().max(254) });

export const POST = ownerRoute({ superadmin: true, stepUp: true }, async (req, _ctx, owner) => {
  const input = await readJson(req, body);
  const result = await inviteAdmin({ ownerId: owner.session.user.id, ip: owner.ip }, input);
  return result.kind === "ok" ? json({ ok: true, id: result.userId }) : consoleRefusal(result);
});