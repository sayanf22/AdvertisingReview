import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClaimFlow } from "@/components/flow/claim-flow";
import { FlowShell } from "@/components/flow/flow-shell";
import { allCodes, getCode } from "@/lib/codes";

export const metadata: Metadata = { title: "Set up your QR", robots: { index: false } };

const open = new Set(["in_stock", "sold", "claim_pending"]);

export function generateStaticParams() {
  return allCodes.filter((c) => open.has(c.status)).map((c) => ({ id: c.id }));
}

/**
 * Bound, held and retired QRs are a 404. The rest is decided by ClaimFlow from the current state:
 * only a Sold card shows the request form. DEMO: sales live in the browser, so the state is read
 * there. Production: this page reads the state on the server and never sends the form for unsold cards.
 */
export default async function SetupPage({ params }: PageProps<"/setup/[id]">) {
  const { id } = await params;
  const code = getCode(id);
  if (!code || !open.has(code.status)) notFound();
  return (
    <FlowShell>
      <ClaimFlow qrId={code.id} />
    </FlowShell>
  );
}
