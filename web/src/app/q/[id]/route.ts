import { scanResponse } from "@/server/scan/handle";

/** QR scan: https://designtotap.in/q/{public_id}. See src/server/scan/handle.ts. */

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return scanResponse(req, (await ctx.params).id, "qr");
}

/** Same redirect, never counted. */
export async function HEAD(req: Request, ctx: Ctx) {
  return scanResponse(req, (await ctx.params).id, "qr");
}
