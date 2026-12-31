import type { Metadata } from "next";
import { FlowShell } from "@/components/flow/flow-shell";
import { ForgotForm } from "@/components/flow/password-reset";

export const metadata: Metadata = { title: "Forgot password", robots: { index: false, follow: false } };

/** Owner console: email a reset link (same endpoint and limits as customers; two-factor stays on). */
export default function OwnerForgotPasswordPage() {
  return (
    <FlowShell>
      <ForgotForm owner />
    </FlowShell>
  );
}
