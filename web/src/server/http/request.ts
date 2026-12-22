import type { z } from "zod";
import { fail } from "./response";

/** Default body cap for JSON endpoints. Larger bodies are refused before parsing. */
export const DEFAULT_MAX_BYTES = 16 * 1024;

/** Reads at most `maxBytes` of the body; throws (400) as soon as the limit is passed. */
async function readCapped(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) throw fail.badRequest();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw fail.badRequest();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Parses a JSON body with a zod schema. Use `z.strictObject(...)` so unknown fields are refused.
 * Non-JSON content type, oversize body, invalid JSON and schema failures all answer the same
 * generic 400 (no hint about which field or rule failed).
 */
export async function readJson<S extends z.ZodType>(req: Request, schema: S, maxBytes = DEFAULT_MAX_BYTES): Promise<z.infer<S>> {
  const type = req.headers.get("content-type") ?? "";
  if (!/^application\/json(\s*;|$)/i.test(type)) throw fail.badRequest();
  const text = await readCapped(req, maxBytes);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail.badRequest();
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw fail.badRequest();
  return parsed.data;
}
