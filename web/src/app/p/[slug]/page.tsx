import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveProfile, ProfileSkeleton } from "@/components/templates/live-profile";
import { getProfile, profiles } from "@/lib/profiles";

export function generateStaticParams() {
  return profiles.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const profile = getProfile(slug);
  return profile ? { title: profile.name, description: profile.tagline } : { title: "AdvertisingReview" };
}

export default function ProfilePage({ params }: PageProps<"/p/[slug]">) {
  return (
    <Suspense fallback={<ProfileSkeleton />}>
      <ProfileContent params={params} />
    </Suspense>
  );
}

/**
 * Demo: the published version lives in the owner's browser, so the client component
 * picks it up. Backend: load profiles.published for this slug on the server and
 * call notFound() when there is none.
 */
async function ProfileContent({ params }: { params: PageProps<"/p/[slug]">["params"] }) {
  const { slug } = await params;
  const safe = /^[a-z0-9-]{1,60}$/.test(slug) ? slug : "";
  return <LiveProfile slug={safe} fallback={(safe && getProfile(safe)) || null} />;
}
