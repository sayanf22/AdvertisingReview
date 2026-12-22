import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { parsePublicId } from "@/server/cards/codes";
import { sellCard } from "@/server/cards/sell";
import { STATUS_NAME } from "@/server/cards/states";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/response";

/**
 * POST /api/staff/sell {publicId} (owner or staff): In stock → Sold, with who sold it and when (audited).
 * `publicId` may be the printed form (AR-XXXX-XXXX-XXXX). 404 for anyone else.
 */

const body = z.strictObject({ publicId: z.string().min(1).max(80) });
const NO_CARD = "No card with this ID.";

export const POST = ownerRoute({ staff: true }, async (req, _ctx, owner) => {
  const input = await readJson(req, body);
  const publicId = parsePublicId(input.publicId);
  if (!publicId) return json({ error: NO_CARD }, { status: 404 });
  const result = await sellCard({ id: owner.session.user.id, ip: owner.ip }, publicId);
  switch (result.kind) {
    case "unknown":
      return json({ error: NO_CARD }, { status: 404 });
    case "state":
      return json(
        {
          error: result.status === "generated" ? "This card isn't in stock yet: download its batch's print file first." : `Already ${STATUS_NAME[result.status]}.`,
          status: result.status,
        },
        { status: 409 },
      );
    case "ok":
      return json({ ok: true, card: result.card });
  }
});
