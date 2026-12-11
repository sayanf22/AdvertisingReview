"use client";

import { ArrowRight, Check, LoaderCircle, RefreshCw } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useState } from "react";
import { AiMark } from "@/components/ui/ai-mark";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { LinkIcon } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import { initialsOf } from "@/lib/draft";
import type { LinkKind, Profile } from "@/lib/types";

export const aiSources: { kind: LinkKind; label: string; placeholder: string }[] = [
  { kind: "website", label: "Website", placeholder: "yourshop.in" },
  { kind: "instagram", label: "Instagram", placeholder: "@yourshop" },
  { kind: "whatsapp", label: "WhatsApp", placeholder: "Phone number" },
  { kind: "maps", label: "Google Maps", placeholder: "Maps link" },
];

export type AiValues = Partial<Record<LinkKind, string>>;

/** Demo stand-in for the DeepSeek pre-fill. The real call runs on the server (SSRF-safe, rate limited). */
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

/** AI pre-fill inside the editor. The result shows in the live preview; nothing changes until "Apply". */
export function AiPanel({ profile, businessName, onApply }: { profile: Profile; businessName: string; onApply: (p: Profile) => void }) {
  const id = useId();
  const [values, setValues] = useState<AiValues>({});
  const [phase, setPhase] = useState<"input" | "running" | "done">("input");
  const [done, setDone] = useState(0);

  const filled = aiSources.filter((s) => values[s.kind]?.trim());
  const tasks = [...filled.map((s) => (s.kind === "maps" ? "Checking Google Maps" : `Reading ${s.label}`)), "Writing the About", "Sorting your buttons"];

  useEffect(() => {
    if (phase !== "running") return;
    if (done >= tasks.length) {
      const t = window.setTimeout(() => setPhase("done"), 400);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setDone((d) => d + 1), 750);
    return () => window.clearTimeout(t);
  }, [phase, done, tasks.length]);

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-ink text-lg text-paper">
          <AiMark />
        </span>
        <div>
          <h2 className="text-xl font-bold">AI pre-fill</h2>
          <p className="text-sm text-slate">Add your links. AI writes the About and sorts the buttons.</p>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {phase === "input" && (
          <m.form
            key="input"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!filled.length) return;
              setDone(0);
              setPhase("running");
            }}
          >
            <div className="space-y-2.5">
              {aiSources.map((s) => (
                <label key={s.kind} htmlFor={`${id}-${s.kind}`} className="flex items-center gap-3 rounded-2xl border border-line p-2 pl-3 transition-colors focus-within:border-ink">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-mist">
                    <LinkIcon kind={s.kind} className="size-4" />
                  </span>
                  <span className="w-20 shrink-0 text-sm font-semibold sm:w-24">{s.label}</span>
                  <input
                    id={`${id}-${s.kind}`}
                    value={values[s.kind] ?? ""}
                    maxLength={300}
                    onChange={(e) => setValues((v) => ({ ...v, [s.kind]: e.target.value }))}
                    placeholder={s.placeholder}
                    className={cn(inputClass, "h-10 min-w-0 flex-1 border-0 bg-mist")}
                  />
                </label>
              ))}
            </div>
            <Button type="submit" size="lg" className="mt-6 w-full" disabled={!filled.length}>
              Build with AI <ArrowRight className="size-4" />
            </Button>
            <p className="mt-3 text-center text-xs font-medium text-slate">AI text can be wrong. Check it before you publish.</p>
          </m.form>
        )}

        {phase !== "input" && (
          <m.div key="run" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            <ul className="space-y-2">
              {tasks.map((t, i) => {
                const state = phase === "done" || i < done ? "done" : i === done ? "active" : "todo";
                return (
                  <li key={t} className={cn("flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold", state === "active" ? "border-ink" : "border-line", state === "todo" && "text-slate")}>
                    <span className={cn("grid size-6 shrink-0 place-items-center rounded-full", state === "done" ? "bg-ink text-paper" : "bg-mist")}>
                      {state === "done" ? <Check className="size-3.5" strokeWidth={3} /> : state === "active" ? <LoaderCircle className="size-3.5 animate-spin" /> : null}
                    </span>
                    {t}
                  </li>
                );
              })}
            </ul>
            {phase === "done" && (
              <m.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-6 grid gap-2.5 sm:grid-cols-2">
                <Button size="lg" onClick={() => onApply(prefill(profile, values, businessName))}>
                  <Check className="size-4" strokeWidth={3} /> Apply to my page
                </Button>
                <Button size="lg" variant="secondary" onClick={() => setPhase("input")}>
                  <RefreshCw className="size-4" /> Start over
                </Button>
              </m.div>
            )}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
