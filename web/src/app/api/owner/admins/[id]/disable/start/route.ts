import { codeStartRoute } from "@/server/console/start-route";

/** POST /api/owner/admins/{id}/disable/start: email a code to disable another superadmin {id}. */
export const POST = codeStartRoute("disable");
