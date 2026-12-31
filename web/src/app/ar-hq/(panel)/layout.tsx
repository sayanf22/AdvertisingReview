import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/admin-shell";
import { currentConsole } from "@/server/next/session";

export const metadata: Metadata = {
  title: { default: "Owner console", template: "%s · Owner console" },
  robots: { index: false, follow: false },
};

/**
 * The console exists only for a console session (superadmin or admin): everyone else, including a signed-in user, gets the
 * same 404 as an unknown address. Checked on the server for every page load; every owner endpoint
 * checks again (src/server/auth/guard.ts).
 */
export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const owner = await currentConsole();
  if (!owner) notFound();
  return (
    <AdminShell email={owner.user.email} role={owner.consoleRole}>
      {children}
    </AdminShell>
  );
}
