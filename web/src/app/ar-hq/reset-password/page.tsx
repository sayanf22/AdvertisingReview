import type { Metadata } from "next";
import { FlowShell } from "@/components/flow/flow-shell";
import { ResetForm } from "@/components/flow/password-reset";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Owner console: opened from the reset email. Resetting doesn't sign in; the console sign-in then asks for the email and the new password. */
export default function OwnerResetPasswordPage() {
  return (
    <FlowShell>
      <ResetForm owner />
    </FlowShell>
  );
}
