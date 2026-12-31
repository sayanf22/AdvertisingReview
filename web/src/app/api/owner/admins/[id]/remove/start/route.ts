import { codeStartRoute } from "@/server/console/start-route";

/** POST /api/owner/admins/{id}/remove/start: email a code to remove another superadmin {id}. */
export const POST = codeStartRoute("remove");
