import { json, notFound, tooMany } from "../http/response";
import type { ConsoleFail } from "./accounts";

/**
 * 404 for an unknown or non-console account, 403 {code: "otp_required"} for a change to another
 * superadmin without the email code, 409 {code, error} for a refused change, 429 for a wait.
 */
export function consoleRefusal(result: ConsoleFail): Response {
  if (result.kind === "not_found") return notFound();
  if (result.kind === "wait") return tooMany(result.waitFor, result.error);
  if (result.kind === "otp_required") return json({ code: "otp_required", error: result.error }, { status: 403 });
  return json({ code: result.code, error: result.error }, { status: 409 });
}
