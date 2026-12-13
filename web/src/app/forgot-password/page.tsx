import type { Metadata } from "next";
import { FlowShell } from "@/components/flow/flow-shell";
import { ForgotForm } from "@/components/flow/password-reset";

export const metadata: Metadata = { title: "Forgot password", robots: { index: false } };

export default function ForgotPasswordPage() {
  return (
    <FlowShell>
      <ForgotForm />
    </FlowShell>
  );
}
