import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConsoleAccounts } from "@/components/admin/console-accounts";
import { currentConsole } from "@/server/next/session";

export const metadata: Metadata = { title: "Accounts" };

/** Superadmins only (console accounts D4): an admin gets the same 404 as an unknown address. Every endpoint checks again. */
export default async function AccountsPage() {
  const me = await currentConsole();
  if (me?.consoleRole !== "superadmin") notFound();
  return <ConsoleAccounts />;
}