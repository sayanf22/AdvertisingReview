"use client";

import { ArrowRight, Check, LoaderCircle, RefreshCw } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useDashboard } from "@/components/dashboard/dashboard-shell";
import { ProfileView } from "@/components/templates/profile-view";
import { AiMark } from "@/components/ui/ai-mark";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { LinkIcon } from "@/components/ui/link-icon";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { cn } from "@/lib/cn";
import { initialsOf, loadDraft, saveDraft } from "@/lib/draft";
import type { LinkKind, Profile } from "@/lib/types";

const ease = [0.22, 1, 0.36, 1] as const;

export const aiSources: { kind: LinkKind; label: string; placeholder: string }[] = [
  { kind: "website", label: "Website", placeholder: "yourshop.in" },
  { kind: "instagram", label: "Instagram", placeholder: "@yourshop" },
  { kind: "whatsapp", label: "WhatsApp", placeholder: "Phone number" },
  { kind: "maps", label: "Google Maps", placeholder: "Maps link" },
];

export type AiValues = Partial<Record<LinkKind, string>>;

/** Demo stand-in for the DeepSeek pre-fill. The real call runs on the server. */
export function prefill(base: Profile, v: AiValues, businessName: string): Profile {
  const name = businessName || base.name || "Your business";
  const links = aiSources
    .filter((s) => v[s.kind]?.trim())
    .map((s, i) => ({
      id: `ai${i}`,
      kind: s.kind,
      label: s.kind === "whatsapp" ? "Chat on WhatsApp" : s.kind === "maps" ? "Directions" : s.label,
      url: v[s.kind]!.trim(),
    }));
  const parts = [
    v.maps?.trim() && "find us on the map",
    (v.instagram?.trim() || v.website?.trim()) && "follow us online",
    v.whatsapp?.trim() && "message us on WhatsApp",
  ].filter(Boolean);
  return {
    ...base,
    name,
    initials: initialsOf(name),
    category: base.category || "Local business",
    tagline: base.tagline || "Visit, call or message us.",
    about: `${name}. ${parts.join(", ").replace(/^./, (c) => c.toUpperCase())}.`,
    links: links.length ? links : base.links,
  };
}

export function AiBuilder() {
  const id = useId();
  const router = useRouter();
  const { email, account } = useDashboard();
  const [values, setValues] = useState<AiValues>({});
  const [phase, setPhase] = useState<"input" | "running" | "result">("input");
  const [done, setDone] = useState(0);
  const [result, setResult] = useState<Profile | null>(null);

  const filled = aiSources.filter((s) => values[s.kind]?.trim());
  const tasks = [...filled.map((s) => (s.kind === "maps" ? "Checking Google Maps" : `Reading ${s.label}`)), "Writing the About", "Sorting your links"];

  useEffect(() => {
    if (phase !== "running") return;
    if (done >= tasks.length) {
      const t = window.setTimeout(() => {
        setResult(prefill(loadDraft(email), values, account.businessName));
        setPhase("result");
      }, 450);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setDone((d) => d + 1), 800);
    return () => window.clearTimeout(t);
  }, [phase, done, tasks.length, values, email, account.businessName]);

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-5xl items-start justify-center px-4 py-10 md:items-center md:py-14">
      <AnimatePresence mode="wait">
        {phase === "input" && (
          <m.form
            key="input"
            onSubmit={(e) => {
              e.preventDefault();
              if (!filled.length) return;
              setDone(0);
              setPhase("running");
            }}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.4, ease }}
            className="w-full max-w-xl rounded-[2rem] bg-paper p-6 sm:p-9"
          >
            <span className="inline-flex items-center gap-2 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-paper">
              <AiMark /> Profile builder
            </span>
            <h1 className="mt-5 text-4xl leading-[1.05] font-extrabold tracking-[-0.03em]">Add your links.</h1>
            <p className="mt-3 text-base text-graphite">AI writes the rest. Add at least one.</p>
            <div className="mt-8 space-y-3">
              {aiSources.map((s) => (
                <label
                  key={s.kind}
                  htmlFor={`${id}-${s.kind}`}
                  className="flex items-center gap-3 rounded-2xl border border-line p-2 pl-3 transition-colors focus-within:border-ink"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mist">
                    <LinkIcon kind={s.kind} className="size-[1.1rem]" />
                  </span>
                  <span className="w-24 shrink-0 text-sm font-semibold sm:w-28">{s.label}</span>
                  <input
                    id={`${id}-${s.kind}`}
                    value={values[s.kind] ?? ""}
                    maxLength={300}
                    onChange={(e) => setValues((v) => ({ ...v, [s.kind]: e.target.value }))}
                    placeholder={s.placeholder}
                    className={cn(inputClass, "h-11 min-w-0 flex-1 border-0 bg-mist")}
                  />
                </label>
              ))}
            </div>
            <Button type="submit" size="lg" className="mt-8 w-full" disabled={!filled.length}>
              Build my profile <ArrowRight className="size-4" />
            </Button>
            <p className="mt-4 text-center text-xs font-medium text-slate">AI text can be wrong. Check it before you publish.</p>
          </m.form>
        )}

        {phase === "running" && (
          <m.div key="running" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, y: -12 }} className="w-full max-w-md">
            <AiProgress tasks={tasks} done={done} />
          </m.div>
        )}

        {phase === "result" && result && (
          <m.div
            key="result"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease }}
            className="grid w-full items-center gap-10 md:grid-cols-2"
          >
            <div className="order-2 md:order-1">
              <span className="inline-flex items-center gap-2 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-paper">
                <Check className="size-3.5" strokeWidth={3} /> Pre-filled
              </span>
              <h1 className="mt-5 text-4xl leading-[1.05] font-extrabold tracking-[-0.03em] md:text-5xl">Your draft is ready.</h1>
              <p className="mt-3 text-base text-graphite">Check the text, add your logo, then publish.</p>
              <div className="mt-8 grid gap-3 sm:grid-cols-2">
                <Button
                  size="lg"
                  onClick={() => {
                    saveDraft(email, result);
                    router.push("/dashboard/editor");
                  }}
                >
                  Use this draft <ArrowRight className="size-4" />
                </Button>
                <Button size="lg" variant="secondary" onClick={() => setPhase("input")}>
                  <RefreshCw className="size-4" /> Start over
                </Button>
              </div>
            </div>
            <div className="dot-grid order-1 rounded-[2rem] bg-paper py-8 md:order-2">
              <PhoneFrame className="max-w-[16rem]">
                <ProfileView profile={result} />
              </PhoneFrame>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function AiProgress({ tasks, done, dark }: { tasks: string[]; done: number; dark?: boolean }) {
  return (
    <div className="flex flex-col items-center text-center">
      <div className="relative grid size-28 place-items-center">
        <span className={cn("absolute inset-0 animate-ripple rounded-full border", dark ? "border-paper" : "border-ink")} />
        <span className={cn("absolute inset-0 animate-ripple rounded-full border [animation-delay:1.2s]", dark ? "border-paper" : "border-ink")} />
        <span className={cn("grid size-20 place-items-center rounded-full text-3xl", dark ? "bg-paper text-ink" : "bg-ink text-paper")}>
          <AiMark />
        </span>
      </div>
      <p className="mt-7 text-xl font-extrabold tracking-tight">Building the profile</p>
      <ul className="mt-6 w-full space-y-2 text-left">
        {tasks.map((t, i) => {
          const state = i < done ? "done" : i === done ? "active" : "todo";
          return (
            <li
              key={t}
              className={cn(
                "flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold transition-colors duration-300",
                dark
                  ? state === "active" ? "border-paper" : "border-white/15"
                  : state === "active" ? "border-ink bg-paper" : "border-line bg-paper",
                state === "todo" && (dark ? "text-white/60" : "text-slate"),
              )}
            >
              <span
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full",
                  state === "done" ? (dark ? "bg-paper text-ink" : "bg-ink text-paper") : dark ? "bg-white/10" : "bg-mist",
                )}
              >
                {state === "done" ? <Check className="size-3.5" strokeWidth={3} /> : state === "active" ? <LoaderCircle className="size-3.5 animate-spin" /> : null}
              </span>
              {t}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
