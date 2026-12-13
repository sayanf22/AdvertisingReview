"use client";

import { ArrowRight, Check, LoaderCircle, RefreshCw } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AiMark } from "@/components/ui/ai-mark";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { LinkIcon } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import { initialsOf } from "@/lib/draft";
import type { LinkKind, Profile } from "@/lib/types";

type InputMode = "url" | "tel" | "text";
export const aiSources: { kind: LinkKind; label: string; placeholder: string; inputMode: InputMode }[] = [
  { kind: "website", label: "Website", placeholder: "yourshop.in", inputMode: "url" },
  { kind: "instagram", label: "Instagram", placeholder: "@yourshop", inputMode: "text" },
  { kind: "whatsapp", label: "WhatsApp", placeholder: "98765 43210", inputMode: "tel" },
  { kind: "maps", label: "Google Maps", placeholder: "Paste the Maps link", inputMode: "url" },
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

  const rootRef = useRef<HTMLDivElement>(null);
  const filled = aiSources.filter((s) => values[s.kind]?.trim());
  const result = useMemo(() => (phase === "done" ? prefill(profile, values, businessName) : null), [phase, profile, values, businessName]);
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
    <div ref={rootRef} className="scroll-mt-32">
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
              // Close the phone keyboard and bring the progress list into view.
              (document.activeElement as HTMLElement | null)?.blur();
              rootRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              setDone(0);
              setPhase("running");
            }}
          >
            <div className="space-y-3">
              {aiSources.map((s, i) => (
                <div key={s.kind} className="rounded-2xl border border-line p-3 transition-colors focus-within:border-ink">
                  <label htmlFor={`${id}-${s.kind}`} className="flex items-center gap-2.5 text-sm font-semibold">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-mist">
                      <LinkIcon kind={s.kind} className="size-4" />
                    </span>
                    {s.label}
                    {values[s.kind]?.trim() && <Check className="ml-auto size-4" strokeWidth={3} aria-label="Added" />}
                  </label>
                  <input
                    id={`${id}-${s.kind}`}
                    value={values[s.kind] ?? ""}
                    maxLength={300}
                    inputMode={s.inputMode}
                    type={s.inputMode === "tel" ? "tel" : "text"}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint={i === aiSources.length - 1 ? "go" : "next"}
                    onKeyDown={(e) => {
                      // The phone keyboard's "Next" key moves to the next field instead of submitting.
                      if (e.key !== "Enter" || i === aiSources.length - 1) return;
                      e.preventDefault();
                      document.getElementById(`${id}-${aiSources[i + 1]!.kind}`)?.focus();
                    }}
                    onChange={(e) => setValues((v) => ({ ...v, [s.kind]: e.target.value }))}
                    placeholder={s.placeholder}
                    className={cn(inputClass, "mt-2.5 h-12 w-full bg-mist text-base")}
                  />
                </div>
              ))}
            </div>
            <Button type="submit" size="lg" className="mt-6 w-full" disabled={!filled.length}>
              Build with AI <ArrowRight className="size-4" />
            </Button>
            <p className="mt-3 text-center text-xs font-medium text-slate">
              {filled.length ? `${filled.length} of ${aiSources.length} added. ` : "Add at least one link. "}AI text can be wrong. Check it before you publish.
            </p>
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
            {phase === "done" && result && (
              <m.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
                <section className="rounded-3xl bg-mist p-4" aria-labelledby={`${id}-result`}>
                  <h3 id={`${id}-result`} className="text-sm font-bold">
                    What AI will add
                  </h3>
                  <p className="mt-3 text-xs font-semibold text-slate">About</p>
                  <p className="mt-1 text-[0.9375rem] leading-relaxed break-words">{result.about}</p>
                  <p className="mt-4 text-xs font-semibold text-slate">Buttons</p>
                  <ul className="mt-2 grid gap-2">
                    {result.links.map((l) => (
                      <li key={l.id} className="flex min-w-0 items-center gap-2.5 rounded-2xl bg-paper px-3 py-2.5 text-sm font-semibold">
                        <LinkIcon kind={l.kind} className="size-4 shrink-0" />
                        <span className="shrink-0">{l.label}</span>
                        <span className="min-w-0 truncate text-xs font-medium text-slate">{l.url}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-4 text-xs text-slate">Nothing changes until you tap Apply. You can edit everything afterwards.</p>
                </section>
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                  <Button size="lg" onClick={() => onApply(result)}>
                    <Check className="size-4" strokeWidth={3} /> Apply to my page
                  </Button>
                  <Button size="lg" variant="secondary" onClick={() => setPhase("input")}>
                    <RefreshCw className="size-4" /> Change links
                  </Button>
                </div>
              </m.div>
            )}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
