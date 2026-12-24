import { sql } from "drizzle-orm";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { CardNotice, type CardNoticeKind } from "@/components/flow/card-notice";
import { ClaimFlow } from "@/components/flow/claim-flow";
import { FlowShell } from "@/components/flow/flow-shell";
import { ScanCheck } from "@/components/flow/scan-check";
import { parsePublicId } from "@/lib/codes";
import { withPublic } from "@/server/db/context";
import { clientIp } from "@/server/http/ip";
import { COUNTED_COOKIE, noteUnknownId, scanCheckRequired, wasCounted } from "@/server/scan/unknown-ids";

export const metadata: Metadata = { title: "Set up your QR", robots: { index: false } };

type CardState = { status: string; locked_until: Date | string | null; business_name: string | null; slug: string | null; published: boolean | null };

/**
 * What a scanned card shows (docs/qr-claim-implementation-plan.md section 4 step 1, D19). /q and /t
 * send every card that doesn't open a page here. The state is read on the server through
 * public_card_state (no row for unknown ids; business name and slug only for active cards), and the
 * card-code form is sent only for a Sold card.
 *
 * After 20 unknown ids from one network in 10 minutes every card screen asks for a robot check first;
 * unknown ids opened here count toward the same limits as /q and /t, once per scan (a scan /q or /t
 * already counted arrives with their marker cookie).
 */
export default async function SetupPage({ params }: PageProps<"/setup/[id]">) {
  await connection();
  const publicId = parsePublicId((await params).id);
  const ip = clientIp(new Headers(await headers()));

  if (await scanCheckRequired(ip)) return screen(<ScanCheck />);

  const state = publicId ? await cardState(publicId) : null;
  if (!publicId || !state) {
    // A scan that came through /q or /t was counted there (marker cookie); anything else counts here.
    const counted = !!publicId && wasCounted((await cookies()).get(COUNTED_COOKIE)?.value, publicId, ip);
    const blocked = counted ? false : (await noteUnknownId(ip)).blocked;
    return screen(<CardNotice kind={blocked ? "limited" : "invalid"} qrId={publicId ?? undefined} />);
  }

  const notice = (kind: CardNoticeKind, title?: string) => screen(<CardNotice kind={kind} qrId={publicId} title={title} />);
  switch (state.status) {
    case "sold":
      return screen(<ClaimFlow qrId={publicId} lockedFor={state.lockedFor} />);
    case "generated":
    case "in_stock":
      return notice("unsold");
    case "claim_pending":
    case "approved":
      return notice("busy");
    case "held":
      return notice("held");
    case "active":
      // Through ./open/route.ts, which redirects to /p/{slug} (from the database, never from the
      // request) with the page marker this page can't set.
      if (state.published && state.slug) redirect(`/setup/${publicId}/open`);
      return notice("soon", state.business_name ?? undefined);
    case "retired":
      return notice("retired");
    default:
      return notice("closed");
  }
}

/** The card's public state, with the seconds left on a wrong-code lock (0 when not locked). */
async function cardState(publicId: string): Promise<(CardState & { lockedFor: number }) | null> {
  const res = await withPublic((tx) => tx.execute<CardState>(sql`select * from public_card_state(${publicId})`));
  const row = res.rows[0];
  if (!row) return null;
  const until = row.locked_until ? new Date(row.locked_until).getTime() : 0;
  return { ...row, lockedFor: Math.max(0, Math.ceil((until - Date.now()) / 1000)) };
}

function screen(children: React.ReactNode) {
  return <FlowShell>{children}</FlowShell>;
}
