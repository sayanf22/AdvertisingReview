import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ProfileView } from "@/components/templates/profile-view";
import { getProfile, profiles } from "@/lib/profiles";
import { isDark } from "@/lib/style";

export function generateStaticParams() {
  return profiles.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const profile = getProfile(slug);
  if (!profile) return { title: "Profile not found" };
  return { title: profile.name, description: profile.tagline };
}

export default function ProfilePage({ params }: PageProps<"/p/[slug]">) {
  return (
    <Suspense fallback={<ProfileSkeleton />}>
      <ProfileContent params={params} />
    </Suspense>
  );
}

async function ProfileContent({ params }: { params: PageProps<"/p/[slug]">["params"] }) {
  const { slug } = await params;
  const profile = getProfile(slug);
  if (!profile) notFound();

  const dark = isDark(profile.style.background);

  return (
    <div
      style={{ "--pbg": profile.style.background } as React.CSSProperties}
      className={dark ? "min-h-dvh bg-(--pbg) md:bg-[#161616]" : "min-h-dvh bg-(--pbg) md:bg-mist"}
    >
      <main className="mx-auto min-h-dvh w-full max-w-[30rem] md:py-10">
        <div className="min-h-dvh overflow-hidden md:min-h-[calc(100dvh-5rem)] md:rounded-[2.5rem] md:shadow-[0_40px_80px_-40px_rgb(0_0_0/0.35)]">
          <ProfileView profile={profile} className="min-h-dvh md:min-h-[calc(100dvh-5rem)]" />
        </div>
      </main>
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <div className="min-h-dvh bg-paper md:bg-mist md:py-10">
      <div className="mx-auto flex min-h-dvh w-full max-w-[30rem] animate-pulse flex-col items-center bg-paper px-5 pt-16 md:min-h-[calc(100dvh-5rem)] md:rounded-[2.5rem]">
        <span className="size-24 rounded-full bg-mist" />
        <span className="mt-6 h-5 w-40 rounded-full bg-mist" />
        <span className="mt-3 h-3 w-24 rounded-full bg-mist" />
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="mt-4 h-13 w-full max-w-sm rounded-full bg-mist first-of-type:mt-10" />
        ))}
      </div>
    </div>
  );
}
