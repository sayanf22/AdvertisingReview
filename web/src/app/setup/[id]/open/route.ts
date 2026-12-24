import { scanResponse } from "@/server/scan/handle";

/**
 * GET /setup/{id}/open: /setup sends an active card with a published page here instead of straight to
 * /p/{slug}, because a page can't set cookies and the redirect has to carry the page marker
 * (src/server/scan/unknown-slugs.ts). Same answers as /q, unknown ids counted the same way, but no
 * scan is counted: /q or /t already counted it, or /setup was opened directly.
 */
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return scanResponse(req, (await ctx.params).id, "qr", { count: false });
}

export async function HEAD(req: Request, ctx: Ctx) {
  return scanResponse(req, (await ctx.params).id, "qr", { count: false });
}
