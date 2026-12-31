import { json, notFound, tooMany } from "../http/response";
import type { ConsoleFail } from "./accounts";

/** 404 for an unknown or non-console account, 409 {code, error} for a refused change, 429 for a wait. */
export function consoleRefusal(result: ConsoleFail): Response {
  if (result.kind === "not_found") return notFound();
  if (result.kind === "wait") return tooMany(result.waitFor, result.error);
  return json({ code: result.code, error: result.error }, { status: 409 });
}
