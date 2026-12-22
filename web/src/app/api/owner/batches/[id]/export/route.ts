import { ownerRoute, uuidParam } from "@/server/auth/guard";
import { exportBatch } from "@/server/cards/batches";
import { notFound } from "@/server/http/response";

/** GET /api/owner/batches/{id}/export (step-up): CSV of Printed ID, QR link, NFC link, status. No card codes. */
export const GET = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (_req, ctx, owner) => {
  const file = await exportBatch({ ownerId: owner.session.user.id, ip: owner.ip }, await uuidParam(ctx.params));
  if (!file) return notFound();
  return new Response(file.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
