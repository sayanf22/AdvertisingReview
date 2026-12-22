import type { z } from "zod";
import { parsePublicId } from "@/lib/codes";
import { fail, json, notFound } from "../http/response";

/** Shared bits of the owner route handlers. */

/** 404 for an unknown row, 409 {error} for a row in the wrong state. */
export function refusal(result: { kind: "not_found" } | { kind: "state"; error: string }): Response {
  return result.kind === "not_found" ? notFound() : json({ error: result.error }, { status: 409 });
}

/** Query string through a strict zod schema (unknown parameters are refused). */
export function readQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const params = new URL(req.url).searchParams;
  const raw: Record<string, string> = {};
  for (const [key, value] of params) {
    if (key in raw) throw fail.badRequest();
    raw[key] = value;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw fail.badRequest();
  return parsed.data;
}

/** A card id from the URL (printed or plain form), 404 when it can't be one. */
export async function publicIdParam(params: Promise<Record<string, string>>, key = "publicId"): Promise<string> {
  const id = parsePublicId((await params)[key] ?? "");
  if (!id) throw fail.notFound();
  return id;
}
