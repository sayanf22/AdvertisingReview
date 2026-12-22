import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { takePrintFile } from "@/server/cards/batches";
import { json, notFound } from "@/server/http/response";

/**
 * POST /api/owner/batches/{id}/print-file (step-up): the one-time print file (ZIP: PDF + CSV with the
 * card codes). Works once, within 24 hours of generation; the stored copy is deleted and the
 * batch's cards become In stock. Afterwards: 410. While generating: 409.
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const batchId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await takePrintFile({ ownerId: owner.session.user.id, ip: owner.ip }, batchId);
  switch (result.kind) {
    case "not_found":
      return notFound();
    case "generating":
      return json({ error: "The print file is still being made. Try again in a minute.", state: "generating" }, { status: 409 });
    case "gone":
      return json(
        { error: "The print file was already downloaded or has expired. Re-issue the card codes to make a new one.", state: result.state },
        { status: 410 },
      );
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
