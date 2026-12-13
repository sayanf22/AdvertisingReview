import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClaimFlow } from "@/components/flow/claim-flow";
import { FlowShell } from "@/components/flow/flow-shell";
import { allCodes, getCode } from "@/lib/codes";

export const metadata: Metadata = { title: "Set up your QR", robots: { index: false } };

export function generateStaticParams() {
  return allCodes.filter((c) => c.status === "sold" || c.status === "claim_pending").map((c) => ({ id: c.id }));
}

/** Only sold QRs (or ones already waiting for approval) can be set up. Everything else is a 404. */
export default async function SetupPage({ params }: PageProps<"/setup/[id]">) {
  const { id } = await params;
  const code = getCode(id);
  if (!code || (code.status !== "sold" && code.status !== "claim_pending")) notFound();
  return (
    <FlowShell>
      <ClaimFlow qrId={code.id} />
    </FlowShell>
  );
}
