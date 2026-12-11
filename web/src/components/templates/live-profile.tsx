"use client";

import { useEffect, useState } from "react";
import { loadPublishedBySlug, usePublishTick } from "@/lib/draft";
import { isDark } from "@/lib/style";
import type { Profile } from "@/lib/types";
import { ProfileView } from "./profile-view";

/**
 * Demo live page. Shows the version the owner last published in this browser, or the
 * built-in sample page. With the backend, /p/{slug} is rendered on the server from
 * profiles.published only, and this component goes away.
 */
export function LiveProfile({ slug, fallback }: { slug: string; fallback: Profile | null }) {
  const tick = usePublishTick();
  const [state, setState] = useState<{ checked: boolean; profile: Profile | null }>({ checked: false, profile: null });

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the published version after mount
    setState({ checked: true, profile: loadPublishedBySlug(slug) ?? fallback });
  }, [slug, fallback, tick]);

  if (!state.checked) return <ProfileSkeleton />;
  if (!state.profile) return <NotFound />;

  const profile = state.profile;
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

function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-mist px-6 text-center">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">This page isn&apos;t available.</h1>
        <p className="mt-2 text-[0.9375rem] text-slate">It may not be published yet.</p>
      </div>
    </main>
  );
}

export function ProfileSkeleton() {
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
