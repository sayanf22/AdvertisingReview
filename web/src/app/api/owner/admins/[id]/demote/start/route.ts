import { codeStartRoute } from "@/server/console/start-route";

/** POST /api/owner/admins/{id}/demote/start: email a code to make another superadmin {id} an admin. */
export const POST = codeStartRoute("demote");
