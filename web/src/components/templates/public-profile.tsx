import { linkHref } from "@/lib/link-href";
import { isDark } from "@/lib/style";
import type { Profile } from "@/lib/types";
import { ProfileView } from "./profile-view";
import { TrackView } from "./track-view";

/**
 * The live page at /p/{slug}, rendered on the server from `profiles.published` only (plan section 11.1,
 * src/server/next/public-page.ts). Same markup as the demo's client-side live page it replaces.
 */
export function PublicProfile({ profile }: { profile: Profile }) {
  const dark = isDark(profile.style.background);
  // Visitors only get buttons that go somewhere; a button without a link stays in the editor.
  const live = { ...profile, links: profile.links.filter((l) => linkHref(l) !== "#") };
  return (
    <div
      style={{ "--pbg": profile.style.background } as React.CSSProperties}
      className={dark ? "min-h-dvh bg-(--pbg) md:bg-[#161616]" : "min-h-dvh bg-(--pbg) md:bg-mist"}
    >
      <main className="mx-auto min-h-dvh w-full max-w-[30rem] md:py-10">
        <div className="min-h-dvh overflow-hidden md:min-h-[calc(100dvh-5rem)] md:rounded-[2.5rem] md:shadow-[0_40px_80px_-40px_rgb(0_0_0/0.35)]">
          <ProfileView profile={live} live className="min-h-dvh md:min-h-[calc(100dvh-5rem)]" />
        </div>
      </main>
      <TrackView slug={profile.slug} />
    </div>
  );
}

function Notice({ title, line }: { title: string; line?: string }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-mist px-6 text-center">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        {line && <p className="mt-2 text-[0.9375rem] text-slate">{line}</p>}
      </div>
    </main>
  );
}

/** No published page for this address (also unknown addresses). */
export function PageNotAvailable() {
  return <Notice title="This page isn't available." line="It may not be published yet." />;
}

/** The account or its card is suspended (plan section 11.1). */
export function PageNoLongerActive() {
  return <Notice title="This page is no longer active." />;
}
