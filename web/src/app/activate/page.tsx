import type { Metadata } from "next";
import { ActivateClient } from "@/components/flow/activate-client";
import { FlowShell } from "@/components/flow/flow-shell";

export const metadata: Metadata = { title: "Enter your setup code", robots: { index: false } };

/** Linked from the approval email and from the sign-in page. */
export default function ActivatePage() {
  return (
    <FlowShell>
      <ActivateClient />
    </FlowShell>
  );
}
