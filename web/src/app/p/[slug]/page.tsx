import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FlowShell } from "@/components/flow/flow-shell";
import { ScanCheck } from "@/components/flow/scan-check";
import { PageNoLongerActive, PublicProfile } from "@/components/templates/public-profile";
import { brand } from "@/lib/brand";
import { pageMetadata } from "@/lib/seo";
import { visitorPage } from "@/server/next/public-page";

/**
 * The live page (plan section 11.1, D3): rendered on the server for every request from the published
 * version only (cached data, expired at once on publish, suspend, reactivate and replace card).
 * The draft is never read here and nothing comes from the visitor's browser.
 *
 *   published, account and card active → the page (Gaadi Hatao pages: noindex)
 *   suspended account or card          → "This page is no longer active."
 *   no published page / unknown slug   → 404 "This page isn't available." (./not-found.tsx)
 *   network over the unknown-address limit (60 in 10 min) → the robot check for every slug, unless
 *     the visit came from a card scan (page marker); passing it opens this one page
 */

const NOINDEX = { index: false, follow: false } as const;

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  await connection();
  const page = await visitorPage((await params).slug);
  if (page.state !== "live") return { title: brand.name, robots: NOINDEX };
  const { profile } = page;
  const name = profile.name || brand.name;
  const meta = pageMetadata({ title: name, description: profile.tagline || `${name} on ${brand.name}.`, path: `/p/${profile.slug}` });
  // Gaadi Hatao pages show the car owner's name and number: kept out of search results. Menu, personal
  // and business pages are the shop's public page and may be indexed (deploy/RUNBOOK.md, "Search engines").
  return profile.kind === "vehicle" ? { ...meta, robots: NOINDEX } : meta;
}

export default async function ProfilePage({ params }: PageProps<"/p/[slug]">) {
  await connection();
  const { slug } = await params;
  const page = await visitorPage(slug);
  if (page.state === "check") {
    return (
      <FlowShell>
        <ScanCheck slug={slug} />
      </FlowShell>
    );
  }
  if (page.state === "none") notFound();
  if (page.state === "inactive") return <PageNoLongerActive />;
  return <PublicProfile profile={page.profile} />;
}
