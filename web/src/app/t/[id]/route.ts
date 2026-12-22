import { scanResponse } from "@/server/scan/handle";

/**
 * NFC tap: https://designtotap.in/t/{public_id}, written to the tag and locked (plan section 3.5), so
 * taps are counted apart from QR scans. Query parameters (NTAG 424 DNA `picc_data`, `cmac`) are ignored.
 */

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return scanResponse(req, (await ctx.params).id, "nfc");
}

/** Same redirect, never counted. */
export async function HEAD(req: Request, ctx: Ctx) {
  return scanResponse(req, (await ctx.params).id, "nfc");
}
