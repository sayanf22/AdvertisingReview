"use client";

import { useState } from "react";
import { Customizer, PaletteGrid } from "@/components/customizer/customizer";
import { KindIcon } from "@/components/dashboard/kind-icon";
import { PresetPicker } from "@/components/editor/preset-picker";
import { ProfileView } from "@/components/templates/profile-view";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { cn } from "@/lib/cn";
import { sampleFor, sampleForPreset } from "@/lib/profiles";
import { applyPreset, getPreset, pageKinds, presetsFor } from "@/lib/templates";
import type { Profile, ProfileKind } from "@/lib/types";

/** Try every page type and template with the full customiser. */
export function TemplateStudio() {
  const [kind, setKind] = useState<ProfileKind>("business");
  const [profile, setProfile] = useState<Profile>(() => sampleFor("business"));

  const switchKind = (k: ProfileKind) => {
    setKind(k);
    setProfile(sampleFor(k));
  };

  const preset = getPreset(profile.preset);

  return (
    <section className="px-3 sm:px-4 md:px-6">
      <div className="no-scrollbar -mx-3 mb-4 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0 md:mb-6 md:justify-center">
        {pageKinds.map((k) => (
          <button
            key={k.id}
            type="button"
            onClick={() => switchKind(k.id)}
            aria-pressed={kind === k.id}
            className={cn(
              "inline-flex h-12 shrink-0 items-center gap-2.5 rounded-full border px-5 text-sm font-semibold transition-colors",
              kind === k.id ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink",
            )}
          >
            <KindIcon kind={k.id} className="size-4" /> {k.name}
          </button>
        ))}
      </div>

      <div className="grid gap-8 rounded-[2rem] bg-mist p-4 sm:p-6 md:rounded-[3rem] lg:grid-cols-[1fr_1.15fr] lg:gap-12 lg:p-12 xl:p-16">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <div className="dot-grid rounded-[2rem] bg-paper/60 py-8">
            <PhoneFrame className="max-w-[16rem] sm:max-w-[18rem]">
              <ProfileView key={`${profile.slug}-${profile.template}`} profile={profile} />
            </PhoneFrame>
          </div>
          <div className="mt-5 flex items-center justify-between gap-4 px-1">
            <div>
              <p className="text-xs font-semibold text-slate">{pageKinds.find((k) => k.id === kind)?.name}</p>
              <p className="text-xl font-bold">{preset?.name}</p>
            </div>
            <p className="text-right text-sm text-slate">{preset?.line}</p>
          </div>
        </div>

        <div className="space-y-7">
          <Block step="1" title="Pick a template">
            <PresetPicker samples profile={profile} value={profile.preset} onPick={(p) => setProfile(applyPreset(sampleForPreset(p.id, kind), p))} />
          </Block>
          <Block step="2" title="Pick a colour palette">
            <PaletteGrid value={profile.style} onChange={(p) => setProfile((cur) => ({ ...cur, style: { ...cur.style, ...p } }))} />
          </Block>
          <Block step="3" title="Fine-tune">
            <Customizer value={profile.style} onChange={(p) => setProfile((cur) => ({ ...cur, style: { ...cur.style, ...p } }))} />
          </Block>
          <p className="text-center text-xs font-medium text-slate">{presetsFor(kind).length} templates for {pageKinds.find((k) => k.id === kind)?.name}.</p>
        </div>
      </div>
    </section>
  );
}

function Block({ step, title, children }: { step: string; title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-3 flex items-center gap-2.5 text-sm font-bold">
        <span className="grid size-6 place-items-center rounded-full bg-ink text-[0.6875rem] text-paper">{step}</span>
        {title}
      </p>
      {children}
    </div>
  );
}
