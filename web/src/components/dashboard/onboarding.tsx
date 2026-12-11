"use client";

import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PresetPicker } from "@/components/editor/preset-picker";
import { ProfileView } from "@/components/templates/profile-view";
import { Button } from "@/components/ui/button";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { PickCard } from "@/components/ui/pick-card";
import { updateAccount } from "@/lib/accounts";
import { cn } from "@/lib/cn";
import { saveDraft } from "@/lib/draft";
import { sampleFor, starterProfile } from "@/lib/profiles";
import { applyPreset, pageKinds, presetsFor } from "@/lib/templates";
import type { ProfileKind } from "@/lib/types";
import { useDashboard } from "./dashboard-shell";
import { KindIcon } from "./kind-icon";

/** First sign-in: pick the page type, then a premade template. */
export function Onboarding() {
  const router = useRouter();
  const { email, account, refresh } = useDashboard();
  const [step, setStep] = useState<0 | 1>(0);
  const [kind, setKind] = useState<ProfileKind | null>(account.kind ?? null);
  const [presetId, setPresetId] = useState<string | undefined>();

  const draft = useMemo(() => (kind ? starterProfile(kind, account.businessName) : null), [kind, account.businessName]);

  const finish = () => {
    if (!kind || !draft) return;
    const preset = presetsFor(kind).find((p) => p.id === presetId) ?? presetsFor(kind)[0]!;
    saveDraft(email, applyPreset(draft, preset));
    updateAccount(email, { kind });
    refresh();
    router.replace("/dashboard/editor");
  };

  return (
    <div className="mx-auto w-full max-w-[72rem] px-4 py-8 sm:px-6 md:py-14 lg:px-10">
      <ol className="mb-8 flex items-center gap-3 text-sm font-semibold" aria-label="Steps">
        {["Page type", "Template"].map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={cn("grid size-7 place-items-center rounded-full text-xs", i <= step ? "bg-ink text-paper" : "bg-cloud text-graphite")}>
              {i < step ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
            </span>
            <span className={i <= step ? "text-ink" : "text-slate"}>{s}</span>
            {i === 0 && <span className="mx-1 h-px w-8 bg-line" />}
          </li>
        ))}
      </ol>

      <AnimatePresence mode="wait">
        {step === 0 ? (
          <m.div key="kind" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
            <h1 className="text-3xl font-extrabold tracking-[-0.03em] md:text-5xl">What is this page for?</h1>
            <p className="mt-2 text-[0.9375rem] text-slate md:text-base">Pick one. You can change it later from Account.</p>

            <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {pageKinds.map((k) => {
                const on = kind === k.id;
                return (
                  <PickCard
                    key={k.id}
                    label={k.name}
                    selected={on}
                    onPick={() => {
                      setKind(k.id);
                      setPresetId(presetsFor(k.id)[0]!.id);
                    }}
                    className={cn(
                      "group flex flex-col rounded-[1.75rem] border-2 bg-paper p-4 text-left transition-[border-color,transform] hover:-translate-y-0.5",
                      on ? "border-ink" : "border-transparent hover:border-line",
                    )}
                  >
                    <span className="pointer-events-none block rounded-[1.25rem] bg-mist p-4">
                      <PhoneFrame className="max-w-[9.5rem]">
                        <ProfileView profile={{ ...sampleFor(k.id), style: { ...sampleFor(k.id).style, animate: false } }} />
                      </PhoneFrame>
                    </span>
                    <span className="mt-4 flex items-center gap-3">
                      <span className={cn("grid size-10 shrink-0 place-items-center rounded-full transition-colors", on ? "bg-ink text-paper" : "bg-mist")}>
                        <KindIcon kind={k.id} className="size-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-base font-bold">{k.name}</span>
                        <span className="block text-sm text-slate">{k.line}</span>
                      </span>
                    </span>
                    <span className="mt-3 text-xs font-medium text-slate">{k.hint}</span>
                  </PickCard>
                );
              })}
            </div>
            <div className="mt-8 flex justify-end">
              <Button size="lg" disabled={!kind} onClick={() => setStep(1)}>
                Next <ArrowRight className="size-4" />
              </Button>
            </div>
          </m.div>
        ) : (
          draft && (
            <m.div key="preset" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
              <h1 className="text-3xl font-extrabold tracking-[-0.03em] md:text-5xl">Choose a template</h1>
              <p className="mt-2 text-[0.9375rem] text-slate md:text-base">Colours, buttons and sections can all be changed next.</p>
              <PresetPicker profile={draft} value={presetId} onPick={(p) => setPresetId(p.id)} className="mt-8" />
              <div className="mt-8 flex items-center justify-between gap-3">
                <Button variant="ghost" size="lg" onClick={() => setStep(0)}>
                  <ArrowLeft className="size-4" /> Back
                </Button>
                <Button size="lg" onClick={finish}>
                  Start editing <ArrowRight className="size-4" />
                </Button>
              </div>
            </m.div>
          )
        )}
      </AnimatePresence>
    </div>
  );
}
