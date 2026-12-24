"use client";

import { ArrowLeft, ArrowRight, BookOpen, Check, UtensilsCrossed } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PresetPicker } from "@/components/editor/preset-picker";
import { ProfileView } from "@/components/templates/profile-view";
import { Button } from "@/components/ui/button";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { PickCard } from "@/components/ui/pick-card";
import { api, ApiError, errorText } from "@/lib/api";
import { cn } from "@/lib/cn";
import { sampleFor, starterProfile } from "@/lib/profiles";
import { pageKinds, presetsFor } from "@/lib/templates";
import type { MenuMode, ProfileKind } from "@/lib/types";
import { useDashboard } from "./dashboard-shell";
import { KindIcon } from "./kind-icon";

type Step = "kind" | "menu" | "template";

const menuOptions: { id: MenuMode; title: string; line: string; points: string[]; icon: React.ComponentType<{ className?: string }> }[] = [
  {
    id: "pages",
    title: "Upload menu photos",
    line: "Recommended. Snap each page of your printed menu.",
    points: ["Fastest to set up", "Add pages one by one", "Customers can zoom in"],
    icon: BookOpen,
  },
  {
    id: "dishes",
    title: "Add dishes",
    line: "Dish names with photos, one by one.",
    points: ["Photo for every dish", "Price is optional", "Grouped by category"],
    icon: UtensilsCrossed,
  },
];

/** First sign-in: page type → (QR Menu: how to show the menu) → template. */
export function Onboarding() {
  const router = useRouter();
  const { account, refresh } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState<Step>("kind");
  const [kind, setKind] = useState<ProfileKind | null>(account.kind ?? null);
  const [menuMode, setMenuMode] = useState<MenuMode>("pages");
  const [presetId, setPresetId] = useState<string | undefined>();

  const steps: { id: Step; label: string }[] = [{ id: "kind", label: "Page type" }, ...(kind === "menu" ? [{ id: "menu" as Step, label: "Menu style" }] : []), { id: "template", label: "Template" }];
  const at = steps.findIndex((s) => s.id === step);

  const draft = useMemo(
    () => (kind ? starterProfile(kind, account.businessName, menuMode, { name: account.ownerName, phone: account.phone }) : null),
    [kind, account.businessName, account.ownerName, account.phone, menuMode],
  );

  /** POST /api/me/onboarding: the server sets the page type and creates the first draft from the template. */
  const finish = async () => {
    if (!kind || !draft || busy) return;
    const preset = presetsFor(kind).find((p) => p.id === presetId) ?? presetsFor(kind)[0]!;
    setBusy(true);
    setError("");
    try {
      await api("/api/me/onboarding", { method: "POST", body: { kind, presetId: preset.id, ...(kind === "menu" ? { menuMode } : {}) } });
    } catch (err) {
      // Already set (another tab or device finished first): carry on to the editor.
      if (!(err instanceof ApiError && err.status === 409)) {
        setBusy(false);
        setError(errorText(err));
        return;
      }
    }
    await refresh();
    router.replace("/dashboard/editor");
  };

  const next = () => setStep(steps[at + 1]!.id);
  const back = () => setStep(steps[at - 1]!.id);

  return (
    <div className="mx-auto w-full max-w-[72rem] px-4 py-8 sm:px-6 md:py-14 lg:px-10">
      <ol className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s.id} className="flex items-center gap-2">
            <span className={cn("grid size-7 place-items-center rounded-full text-xs", i <= at ? "bg-ink text-paper" : "bg-cloud text-graphite")}>
              {i < at ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
            </span>
            <span className={i <= at ? "text-ink" : "text-slate"}>{s.label}</span>
            {i < steps.length - 1 && <span className="mx-1 h-px w-6 bg-line sm:w-8" />}
          </li>
        ))}
      </ol>

      <AnimatePresence mode="wait">
        {step === "kind" && (
          <m.div key="kind" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
            <h1 className="text-3xl font-extrabold tracking-[-0.03em] md:text-5xl">What is this page for?</h1>
            <p className="mt-2 text-[0.9375rem] text-slate md:text-base">Pick one. You can change it later from Account.</p>
            <div className="mt-8 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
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
                    className={cn("group flex flex-col rounded-[1.75rem] border-2 bg-paper p-3.5 text-left transition-[border-color,transform] hover:-translate-y-0.5 sm:p-4", on ? "border-ink" : "border-transparent hover:border-line")}
                  >
                    <span className="block rounded-[1.25rem] bg-mist p-3 sm:p-4">
                      <PhoneFrame className="max-w-[8.5rem] sm:max-w-[9.5rem]">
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
                  </PickCard>
                );
              })}
            </div>
            <Nav onNext={next} nextDisabled={!kind} />
          </m.div>
        )}

        {step === "menu" && (
          <m.div key="menu" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
            <h1 className="text-3xl font-extrabold tracking-[-0.03em] md:text-5xl">How will you show your menu?</h1>
            <p className="mt-2 text-[0.9375rem] text-slate md:text-base">You can switch any time in the editor.</p>
            <div className="mt-8 grid gap-3 md:grid-cols-2" role="radiogroup" aria-label="Menu style">
              {menuOptions.map((o) => {
                const on = menuMode === o.id;
                return (
                  <button
                    key={o.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setMenuMode(o.id)}
                    className={cn("flex flex-col rounded-[1.75rem] border-2 bg-paper p-6 text-left transition-[border-color,transform] hover:-translate-y-0.5", on ? "border-ink" : "border-transparent hover:border-line")}
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className={cn("grid size-12 place-items-center rounded-2xl transition-colors", on ? "bg-ink text-paper" : "bg-mist")}>
                        <o.icon className="size-6" />
                      </span>
                      <span className={cn("grid size-6 place-items-center rounded-full border-2", on ? "border-ink bg-ink text-paper" : "border-line")}>{on && <Check className="size-3.5" strokeWidth={3} />}</span>
                    </span>
                    <span className="mt-5 text-xl font-bold">{o.title}</span>
                    <span className="mt-1 text-sm text-slate">{o.line}</span>
                    <ul className="mt-4 space-y-1.5">
                      {o.points.map((p) => (
                        <li key={p} className="flex items-center gap-2 text-sm font-medium">
                          <Check className="size-3.5 shrink-0" strokeWidth={3} /> {p}
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}
            </div>
            <Nav onBack={back} onNext={next} />
          </m.div>
        )}

        {step === "template" && draft && (
          <m.div key="template" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
            <h1 className="text-3xl font-extrabold tracking-[-0.03em] md:text-5xl">Choose a template</h1>
            <p className="mt-2 text-[0.9375rem] text-slate md:text-base">Colours, buttons and sections can all be changed next.</p>
            <PresetPicker profile={draft} value={presetId} onPick={(p) => setPresetId(p.id)} className="mt-8" />
            {error && (
              <p className="mt-6 text-sm font-semibold" role="alert">
                {error}
              </p>
            )}
            <Nav onBack={back} onNext={() => void finish()} nextDisabled={busy} nextLabel="Start editing" />
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Nav({ onBack, onNext, nextDisabled, nextLabel = "Next" }: { onBack?: () => void; onNext: () => void; nextDisabled?: boolean; nextLabel?: string }) {
  return (
    <div className="sticky bottom-0 -mx-4 mt-8 flex items-center justify-between gap-3 bg-mist/90 px-4 py-4 backdrop-blur sm:static sm:mx-0 sm:bg-transparent sm:px-0 sm:backdrop-blur-none">
      {onBack ? (
        <Button variant="ghost" size="lg" onClick={onBack}>
          <ArrowLeft className="size-4" /> Back
        </Button>
      ) : (
        <span />
      )}
      <Button size="lg" onClick={onNext} disabled={nextDisabled}>
        {nextLabel} <ArrowRight className="size-4" />
      </Button>
    </div>
  );
}
