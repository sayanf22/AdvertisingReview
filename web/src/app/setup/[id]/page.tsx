import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FlowShell } from "@/components/flow/flow-shell";
import { SetupCodeForm } from "@/components/flow/setup-code-form";
import { allCodes, getCode } from "@/lib/codes";

export const metadata: Metadata = { title: "Verify setup code", robots: { index: false } };


export function generateStaticParams() {
  return allCodes.filter((c) => c.status === "sold").map((c) => ({ id: c.id }));
}

export default async function SetupPage({ params }: PageProps<"/setup/[id]">) {
  const { id } = await params;
  const code = getCode(id);
  if (!code || code.status !== "sold") notFound();

  return (
    <FlowShell>
      <SetupCodeForm qrId={code.id} demoCode={code.setupCode} />
    </FlowShell>
  );
}
