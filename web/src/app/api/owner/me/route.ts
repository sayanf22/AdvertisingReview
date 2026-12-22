import { ownerRoute } from "@/server/auth/guard";
import { stepUpUntil } from "@/server/auth/step-up";
import { json } from "@/server/http/response";

/**
 * GET /api/owner/me → {user: {id, email, name, role}, session: {expiresAt}, stepUp: {fresh, until}}
 * The console uses it for the header and to know whether a sensitive action will ask for a code.
 */
export const GET = ownerRoute({}, async (_req, _ctx, owner) => {
  const { user, session } = owner.session;
  const until = await stepUpUntil(session.id);
  return json({
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    session: { expiresAt: session.expiresAt },
    stepUp: { fresh: until !== null, until },
  });
});
