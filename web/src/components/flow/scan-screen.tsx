import { ArrowRight, Ban, KeyRound, Mail, MailCheck, PackageCheck, ShieldAlert } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { FlowShell } from "@/components/flow/flow-shell";
import { ButtonLink } from "@/components/ui/button";
import { Qr } from "@/components/ui/qr";
import { formatId, getCode, qrUrl } from "@/lib/codes";

const steps = [
  { icon: Mail, title: "Your email", line: "The one you gave at the shop" },
  { icon: MailCheck, title: "Shop approves", line: "We email you a setup code" },
  { icon: KeyRound, title: "Code and password, then build", line: "Your page goes live on this QR" },
];

/**
 * What a scanned QR (`/q`) or tapped NFC card (`/t`) opens. One screen per QR state
 * (docs/qr-claim-implementation-plan.md section 4, step 1). Only `sold` codes can start a claim.
 * Production: this is a small route handler that also counts the scan and returns 302 for active codes.
 */
export function ScanScreen({ id }: { id: string; medium: "qr" | "nfc" }) {
  const code = getCode(id);
  if (!code) notFound();
  if (code.status === "active" && code.businessSlug) redirect(`/p/${code.businessSlug}`);

  const label = formatId(code.id);

  const notice = (icon: React.ReactNode, title: string, line: string) => (
    <FlowShell>
      <div className="flex flex-col items-center py-2 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-mist">{icon}</span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight">{title}</h1>
        <p className="mt-2 max-w-xs text-[0.9375rem] text-slate">{line}</p>
        <p className="mt-6 rounded-full bg-mist px-3 py-1 font-mono text-xs font-semibold">{label}</p>
      </div>
    </FlowShell>
  );

  switch (code.status) {
    case "in_stock":
      // DEMO: a sale made on the Sell screen is stored in the browser, so the setup page decides.
      // Production: the server knows the state and shows "Not activated yet" here.
      redirect(`/setup/${code.id}`);
    case "claim_pending":
    case "approved":
      // Same screen for "waiting" and "code sent", so a passer-by learns nothing; the claim flow shows the right step.
      redirect(`/setup/${code.id}`);
    case "held":
      return notice(<ShieldAlert className="size-6" />, "On hold", "This QR is on hold. Please contact the shop.");
    case "retired":
    case "active":
      return notice(<Ban className="size-6" />, "No longer active", "This QR has been replaced and no longer opens a page.");
  }

  return (
    <FlowShell>
      <div className="flex items-center gap-4">
        <div className="size-20 shrink-0 rounded-2xl border border-line p-2">
          <Qr value={qrUrl(code.id)} className="w-full" />
        </div>
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-[0.6875rem] font-semibold text-paper">
            <PackageCheck className="size-3.5" /> Sold · ready to set up
          </span>
          <p className="mt-2 truncate font-mono text-sm font-semibold">{label}</p>
        </div>
      </div>

      <h1 className="mt-8 text-3xl leading-tight font-extrabold tracking-[-0.03em]">
        Let&apos;s set up
        <br />
        your page.
      </h1>

      <ol className="mt-7 space-y-2">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-center gap-4 rounded-2xl border border-line p-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mist">
              <s.icon className="size-[1.1rem]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold">{s.title}</span>
              <span className="block text-[0.8125rem] text-slate">{s.line}</span>
            </span>
            <span className="text-xs font-semibold text-slate tabular-nums">0{i + 1}</span>
          </li>
        ))}
      </ol>

      <ButtonLink href={`/setup/${code.id}`} size="lg" className="mt-8 w-full">
        Start setup
        <ArrowRight className="size-4 transition-transform group-hover/btn:translate-x-0.5" />
      </ButtonLink>
      <p className="mt-4 text-center text-xs font-medium text-slate">Only use this page on designtotap.in</p>
    </FlowShell>
  );
}
