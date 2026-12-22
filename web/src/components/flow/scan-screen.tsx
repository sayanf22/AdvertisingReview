import { Ban, ShieldAlert } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { FlowShell } from "@/components/flow/flow-shell";
import { formatId, getCode } from "@/lib/codes";

/**
 * What a scanned QR (`/q`) or tapped NFC card (`/t`) opens (docs/qr-claim-implementation-plan.md
 * section 4, step 1). A bound card opens its business page. A new card goes to /setup, which shows
 * "not activated yet", the card-code step or "being set up" depending on its state.
 *
 * DEMO: sales and sign-ups made in the console are stored in the browser, so /setup reads the state
 * there. Production: this is a small route handler that counts the scan and answers from the database
 * (302 to /p/{slug} for active cards, the state screen otherwise).
 */
export function ScanScreen({ id }: { id: string; medium: "qr" | "nfc" }) {
  const code = getCode(id);
  if (!code) notFound();
  if (code.status === "active" && code.businessSlug) redirect(`/p/${code.businessSlug}`);

  const notice = (icon: React.ReactNode, title: string, line: string) => (
    <FlowShell>
      <div className="flex flex-col items-center py-2 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-mist">{icon}</span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight">{title}</h1>
        <p className="mt-2 max-w-xs text-[0.9375rem] text-slate">{line}</p>
        <p className="mt-6 rounded-full bg-mist px-3 py-1 font-mono text-xs font-semibold">{formatId(code.id)}</p>
      </div>
    </FlowShell>
  );

  switch (code.status) {
    case "held":
      return notice(<ShieldAlert className="size-6" />, "On hold", "This card is on hold. Please contact the shop.");
    case "retired":
    case "active":
      return notice(<Ban className="size-6" />, "No longer active", "This card has been replaced and no longer opens a page.");
    default:
      redirect(`/setup/${code.id}`);
  }
}
