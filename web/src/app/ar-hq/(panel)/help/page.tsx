import type { Metadata } from "next";
import { Suspense } from "react";
import { HelpCenter, type HelpTab } from "@/components/admin/help-center";

export const metadata: Metadata = { title: "How to use" };

const TABS: HelpTab[] = ["dashboard", "activate", "login", "customer"];

export default function HelpPage({ searchParams }: PageProps<"/ar-hq/help">) {
  return (
    <Suspense>
      <Help searchParams={searchParams} />
    </Suspense>
  );
}

async function Help({ searchParams }: { searchParams: PageProps<"/ar-hq/help">["searchParams"] }) {
  const { v, at } = await searchParams;
  const tab = TABS.find((t) => t === v) ?? "dashboard";
  return <HelpCenter key={`${tab}-${String(at)}`} tab={tab} at={typeof at === "string" ? at : undefined} linked={v !== undefined} />;
}
