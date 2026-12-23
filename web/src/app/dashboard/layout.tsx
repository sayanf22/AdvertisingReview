import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { PUBLIC_HOME } from "@/lib/brand";
import { currentSession } from "@/server/next/session";
import { accountOf } from "@/server/profiles/account";

export const metadata: Metadata = {
  title: { default: "Dashboard", template: "%s · Dashboard" },
  robots: { index: false, follow: false },
};

/**
 * The dashboard opens only for an activated user session, checked on the server for every page load
 * (src/proxy.ts only redirects when no cookie is present). Every API the screens call checks again.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (session.user.role !== "user") redirect(PUBLIC_HOME);
  const account = await accountOf(session.user.id);
  if (!account) redirect("/login");
  return <DashboardShell account={account}>{children}</DashboardShell>;
}
