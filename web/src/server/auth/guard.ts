import { z } from "zod";
import { clientIp } from "../http/ip";
import { assertSameOrigin } from "../http/origin";
import { readJson } from "../http/request";
import { fail, route } from "../http/response";
import { consoleRoleOf, type ConsoleRole } from "./console-roles";
import { requireConsole, requireSuperadmin, requireUser, type AppSession } from "./session";
import { requireStepUp } from "./step-up";

/**
 * Wrapper for owner-console route handlers (plan section 7, D21, console accounts D4):
 *
 * 1. the session must be a console account's (superadmin or admin): everyone else gets 404, so the
 *    console can't even be confirmed to exist;
 * 2. state-changing methods must come from our own origin (403);
 * 3. superadmin-only actions refuse an admin (403 {code: "superadmin_required"});
 * 4. sensitive actions need a fresh password check (403 {code: "step_up_required"}).
 *
 * Every check runs on the server for every request; the proxy only redirects. The role comes from
 * the session, never from the request.
 */

export type OwnerContext = { session: AppSession; ip: string; role: ConsoleRole };
type Options = { stepUp?: boolean; superadmin?: boolean };

export function ownerRoute<C = unknown>(options: Options, handler: (req: Request, ctx: C, owner: OwnerContext) => Promise<Response>) {
  return route<C>(async (req, ctx) => {
    const session = await requireConsole(req.headers);
    assertSameOrigin(req);
    if (options.superadmin) requireSuperadmin(session);
    if (options.stepUp) await requireStepUp(session);
    return handler(req, ctx, { session, ip: clientIp(req), role: consoleRoleOf(session.user.role)! });
  });
}

export type UserContext = { session: AppSession; userId: string; ip: string };

/**
 * Wrapper for the signed-in user's endpoints (/api/me/*): an activated user session (401 otherwise),
 * same-origin on state-changing methods (403). The user id for every query comes from the session,
 * never from the request.
 */
export function userRoute<C = unknown>(handler: (req: Request, ctx: C, user: UserContext) => Promise<Response>) {
  return route<C>(async (req, ctx) => {
    const session = await requireUser(req.headers);
    assertSameOrigin(req);
    return handler(req, ctx, { session, userId: session.user.id, ip: clientIp(req) });
  });
}

/** Ids in owner URLs are uuids (users, batches), never emails. 404 for anything else. */
export async function uuidParam(params: Promise<Record<string, string>>, key = "id"): Promise<string> {
  const value = (await params)[key];
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw fail.notFound();
  return parsed.data;
}

const empty = z.strictObject({});

/** For actions without fields: no body, or `{}`. Anything else is refused. */
export async function readNoFields(req: Request): Promise<void> {
  const length = req.headers.get("content-length");
  if (!req.body || length === "0") return;
  await readJson(req, empty);
}
