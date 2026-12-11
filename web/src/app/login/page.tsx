import type { Metadata } from "next";
import { FlowShell } from "@/components/flow/flow-shell";
import { LoginClient } from "@/components/flow/login-client";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default function LoginPage() {
  return (
    <FlowShell>
      <LoginClient />
    </FlowShell>
  );
}
