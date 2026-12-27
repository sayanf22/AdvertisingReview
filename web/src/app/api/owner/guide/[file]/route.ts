import { readFile } from "node:fs/promises";
import path from "node:path";
import { ownerRoute } from "@/server/auth/guard";
import { notFound } from "@/server/http/response";

/**
 * GET /api/owner/guide/{file}: the console screenshots used by the owner's guide (recorded by
 * `npm run guide:capture`). Only for a signed-in owner, so the console's screens stay private.
 */
const NAME = /^o-[a-z-]{1,30}-(m|d)\.webp$/;

export const GET = ownerRoute<{ params: Promise<{ file: string }> }>({}, async (_req, ctx) => {
  const { file } = await ctx.params;
  if (!NAME.test(file)) return notFound();
  try {
    const bytes = await readFile(path.join(process.cwd(), "guide-assets", file));
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return notFound();
  }
});
