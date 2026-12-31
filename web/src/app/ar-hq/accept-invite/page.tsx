import type { Metadata } from "next";
import { AcceptInviteForm } from "@/components/admin/accept-invite-form";
import { FlowShell } from "@/components/flow/flow-shell";

export const metadata: Metadata = { title: "Set your password", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Owner console: opened from a console invite email (console accounts D6). Outside the (panel) group, so
 * it works without a session; the proxy adds no-store, noindex and no-referrer. Setting the password
 * doesn't sign in.
 */
export default function AcceptInvitePage() {
  return (
    <FlowShell>
      <AcceptInviteForm />
    </FlowShell>
  );
}
