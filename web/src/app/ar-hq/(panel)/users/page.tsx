import type { Metadata } from "next";
import { Suspense } from "react";
import { UsersManager } from "@/components/admin/users-manager";
import type { AccountStatus } from "@/lib/types";

export const metadata: Metadata = { title: "Users" };

const TABS: AccountStatus[] = ["pending", "approved", "suspended", "rejected"];

export default function UsersPage({ searchParams }: PageProps<"/ar-hq/users">) {
  return (
    <Suspense>
      <Users searchParams={searchParams} />
    </Suspense>
  );
}

async function Users({ searchParams }: { searchParams: PageProps<"/ar-hq/users">["searchParams"] }) {
  const { tab, q } = await searchParams;
  const initial = {
    tab: TABS.find((t) => t === tab),
    // Shown in the search box only; the list itself is searched on the server with the same checks.
    q: typeof q === "string" ? q.slice(0, 100) : undefined,
  };
  return <UsersManager key={`${String(tab)}-${String(q)}`} initial={initial} />;
}
