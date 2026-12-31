import { codeStartRoute } from "@/server/console/start-route";

/** POST /api/owner/admins/{id}/promote/start: email a code to make the active admin {id} a superadmin. */
export const POST = codeStartRoute("promote");
