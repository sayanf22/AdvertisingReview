"use client";

import { Check } from "lucide-react";
import { m } from "motion/react";
import { ProfileView } from "@/components/templates/profile-view";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { PickCard } from "@/components/ui/pick-card";
import { cn } from "@/lib/cn";
import { sampleForPreset } from "@/lib/profiles";
import { applyPreset, presetsFor, type Preset } from "@/lib/templates";
import type { Profile } from "@/lib/types";

/** Four premade templates for the page type, each shown as a live mini phone. */
export function PresetPicker({
  profile,
  value,
  onPick,
  className,
  samples = false,
}: {
  profile: Profile;
  value?: string;
  onPick: (p: Preset) => void;
  className?: string;
  /** Website demo only: each card shows its own sample shop. The editor always previews the user's page. */
  samples?: boolean;
}) {
  return (
    <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", className)}>
      {presetsFor(profile.kind).map((p) => {
        const on = value === p.id;
        const preview = applyPreset(samples ? sampleForPreset(p.id, profile.kind) : profile, p);
        return (
          <PickCard
            key={p.id}
            label={`${p.name} template`}
            selected={on}
            onPick={() => onPick(p)}
            className={cn(
              "group relative flex flex-col rounded-[1.5rem] border-2 bg-paper p-2.5 text-left transition-[border-color,transform] duration-200 hover:-translate-y-0.5",
              on ? "border-ink" : "border-line hover:border-steel",
            )}
          >
            {on && (
              <m.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute top-3 right-3 z-10 grid size-6 place-items-center rounded-full bg-ink text-paper">
                <Check className="size-3.5" strokeWidth={3} />
              </m.span>
            )}
            <span className="pointer-events-none block rounded-[1.1rem] bg-mist px-3 py-3">
              <PhoneFrame className="max-w-[8.5rem]">
                <ProfileView profile={{ ...preview, style: { ...preview.style, animate: false } }} />
              </PhoneFrame>
            </span>
            <span className="mt-2.5 block px-1 text-sm font-bold">{p.name}</span>
            <span className="block px-1 pb-1 text-xs text-slate">{p.line}</span>
          </PickCard>
        );
      })}
    </div>
  );
}
