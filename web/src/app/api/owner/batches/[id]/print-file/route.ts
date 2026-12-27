import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { printBatch } from "@/server/cards/batches";
import { json, notFound, tooMany } from "@/server/http/response";
/**
 * POST /api/owner/batches/{id}/print-file (owner session, same origin): the print file (ZIP: a PDF
 * with every card's front + a CSV of ids and links). Cards have no card code (FEAT-0), so the file holds
 * nothing secret: it is built now, never stored, and can be downloaded again (30 per hour per owner).
 * No authenticator code: making the batch already asked for one. While generating: 409.
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (req, ctx, owner) => {
  const batchId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await printBatch({ ownerId: owner.session.user.id, ip: owner.ip }, batchId);
  switch (result.kind) {
    case "not_found":
      return notFound();
    case "generating":
      return json({ error: "The batch is still being made. Try again in a minute.", state: "generating" }, { status: 409 });
    case "failed":
      return json({ error: "This batch couldn't be made. Make a new batch.", state: "failed" }, { status: 409 });
    case "limited":
      return tooMany(result.retryAfter, "Too many print files in the last hour. Please try again later.");
    case "ok":
      return new Response(new Uint8Array(result.zip), {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${result.filename}"`,
          "Content-Length": String(result.zip.length),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
  }
});
