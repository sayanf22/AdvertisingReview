import type { Metadata } from "next";
import { FlowShell } from "@/components/flow/flow-shell";
import { ResetForm } from "@/components/flow/password-reset";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false }, referrer: "no-referrer" };

export default function ResetPasswordPage() {
  return (
    <FlowShell>
      <ResetForm />
    </FlowShell>
  );
}
