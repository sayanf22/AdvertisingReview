import { Ban, Clock, ShieldAlert, Store } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { formatId } from "@/lib/codes";

/**
 * The state screens a scanned card can show (docs/qr-claim-implementation-plan.md section 4, step 1).
 * Rendered by /setup/{id} on the server from the card's state, and by the card flow when the state
 * changes while the buyer is on the page (e.g. the card goes On hold).
 */
export type CardNoticeKind = "invalid" | "unsold" | "busy" | "held" | "closed" | "retired" | "soon" | "limited";

const copy: Record<CardNoticeKind, { icon: React.ReactNode; title: string; line?: string }> = {
  invalid: { icon: <Ban className="size-6" />, title: "This code isn't valid." },
  unsold: { icon: <Store className="size-6" />, title: "Not activated yet", line: "This card hasn't been sold. Buy it at the shop to set it up." },
  busy: { icon: <Clock className="size-6" />, title: "This card is being set up", line: "If it's yours, sign in with your email and password once the shop approves it." },
  held: { icon: <ShieldAlert className="size-6" />, title: "On hold", line: "This card is on hold until the shop checks it. Please contact the shop." },
  closed: { icon: <ShieldAlert className="size-6" />, title: "No longer active", line: "This card no longer opens a page. Please contact the shop." },
  retired: { icon: <Ban className="size-6" />, title: "No longer active", line: "This card has been replaced and no longer opens a page." },
  soon: { icon: <Clock className="size-6" />, title: "Coming soon", line: "This page is being built. Check back soon." },
  limited: { icon: <ShieldAlert className="size-6" />, title: "Too many tries", line: "Too many codes were opened from this network. Please try again later." },
};

export function CardNotice({ kind, qrId, title }: { kind: CardNoticeKind; qrId?: string; title?: string }) {
  const c = copy[kind];
  return (
    <div className="flex flex-col items-center py-2 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-mist">{c.icon}</span>
      <h1 className="mt-5 text-2xl font-extrabold tracking-tight">{title || c.title}</h1>
      {c.line && <p className="mt-2 max-w-xs text-[0.9375rem] text-slate">{c.line}</p>}
      {qrId && <p className="mt-6 rounded-full bg-mist px-3 py-1 font-mono text-xs font-semibold">{formatId(qrId)}</p>}
      {kind === "busy" && (
        <ButtonLink href="/login" variant="secondary" size="lg" className="mt-6 w-full">
          Sign in
        </ButtonLink>
      )}
    </div>
  );
}
