"use client";

import { ArrowRight, Check, LoaderCircle, Play, RotateCcw } from "lucide-react";
import { AnimatePresence, m, useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { aiSources, prefill, type AiValues } from "@/components/editor/ai-builder";
import { ProfileView } from "@/components/templates/profile-view";
import { AiMark } from "@/components/ui/ai-mark";
import { Button, ButtonLink } from "@/components/ui/button";
import { LinkIcon } from "@/components/ui/link-icon";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { TextReveal } from "@/components/ui/text-reveal";
import { cn } from "@/lib/cn";
import { blankProfile } from "@/lib/profiles";
import { defaultStyle } from "@/lib/style";

const sample: AiValues = {
  website: "greenleafcafe.in",
  instagram: "@greenleaf.cafe",
  whatsapp: "+91 98xxx xxx10",
  maps: "maps.app.goo.gl/greenleaf",
};

const base = {
  ...blankProfile("Green Leaf Café"),
  category: "Café",
  tagline: "Coffee, bakes and a quiet corner.",
  style: { ...defaultStyle, radius: 80, buttonStyle: "soft" as const },
};

export function AiSection() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-120px" });
  const [values, setValues] = useState<AiValues>(sample);
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const [done, setDone] = useState(0);

  const filled = aiSources.filter((s) => values[s.kind]?.trim());
  const tasks = [...filled.map((s) => (s.kind === "maps" ? "Checking Google Maps" : `Reading ${s.label}`)), "Writing the About", "Sorting the links"];
  const result = prefill(base, values, "Green Leaf Café");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the demo once it scrolls into view
    if (inView) setPhase("running");
  }, [inView]);

  useEffect(() => {
    if (phase !== "running") return;
    if (done >= tasks.length) {
      const t = window.setTimeout(() => setPhase("done"), 400);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setDone((d) => d + 1), 750);
    return () => window.clearTimeout(t);
  }, [phase, done, tasks.length]);

  const run = () => {
    if (!filled.length) return;
    setDone(0);
    setPhase("running");
  };

  return (
    <section id="ai" className="scroll-mt-16 px-3 sm:px-4 md:px-6">
      <div ref={ref} className="section-y overflow-hidden rounded-[2rem] bg-ink text-paper md:rounded-[3rem]">
        {/* minmax(0, …) columns and min-w-0 children: the column can never grow wider than the card,
            even with large phone text settings. */}
        <div className="wrap grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16">
          <div className="min-w-0">
            <p className="eyebrow flex items-center gap-2 text-white/70">
              <AiMark className="shrink-0 text-sm" /> <span className="min-w-0">AI profile builder · Live demo</span>
            </p>
            <TextReveal lines={["Add links.", "Get a profile."]} className="mt-4 text-4xl leading-[1.05] font-extrabold tracking-[-0.03em] md:text-5xl xl:text-6xl" />
            <p className="mt-5 max-w-md text-base leading-relaxed text-white/80 md:text-lg">
              AI reads the links and Google Maps, writes the About and sorts the buttons.
            </p>

            <div className="mt-9 rounded-[1.75rem] border border-white/15 bg-white/[0.04] p-4 sm:p-5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {aiSources.map((s) => (
                  <label key={s.kind} className="flex min-w-0 items-center gap-2.5 rounded-2xl bg-white/[0.06] p-2 pl-2.5 focus-within:ring-1 focus-within:ring-white/50">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10">
                      <LinkIcon kind={s.kind} className="size-4" />
                    </span>
                    <input
                      value={values[s.kind] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [s.kind]: e.target.value }))}
                      aria-label={s.label}
                      placeholder={s.label}
                      maxLength={120}
                      size={1}
                      className="h-9 w-full min-w-0 flex-1 truncate bg-transparent text-sm font-medium text-paper outline-none placeholder:text-white/50"
                    />
                  </label>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button variant="light" onClick={run} disabled={phase === "running" || !filled.length}>
                  {phase === "running" ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : phase === "done" ? (
                    <RotateCcw className="size-4" />
                  ) : (
                    <Play className="size-4 fill-current" />
                  )}
                  {phase === "running" ? "Building" : phase === "done" ? "Run again" : "Run demo"}
                </Button>
                <span className="text-sm font-medium text-white/70 tabular-nums">
                  {phase === "running" ? `${Math.min(done + 1, tasks.length)} of ${tasks.length}` : phase === "done" ? "Draft ready to edit" : "Edit the links, then run"}
                </span>
              </div>

              <ol className="mt-4 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {tasks.map((t, i) => {
                  const state = phase === "done" || i < done ? "done" : phase === "running" && i === done ? "active" : "todo";
                  return (
                    <li key={t} className={cn("flex items-center gap-2 text-[0.8125rem] font-semibold", state === "todo" ? "text-white/60" : "text-paper")}>
                      <span className={cn("grid size-5 shrink-0 place-items-center rounded-full", state === "done" ? "bg-paper text-ink" : "bg-white/10")}>
                        {state === "done" ? <Check className="size-3" strokeWidth={3} /> : state === "active" ? <LoaderCircle className="size-3 animate-spin" /> : null}
                      </span>
                      {t}
                    </li>
                  );
                })}
              </ol>
            </div>

            <ButtonLink href="/login" variant="light" size="lg" className="mt-8">
              Build yours
              <ArrowRight className="size-4 transition-transform group-hover/btn:translate-x-0.5" />
            </ButtonLink>
          </div>

          <div className="relative min-w-0 rounded-[2rem] bg-white/[0.05] px-4 py-8">
            <PhoneFrame className="max-w-[15.5rem] sm:max-w-[17rem]">
              <AnimatePresence mode="wait">
                {phase === "done" ? (
                  <m.div key="result" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
                    <ProfileView profile={result} />
                  </m.div>
                ) : (
                  <m.div key="skeleton" exit={{ opacity: 0 }} className="flex flex-col items-center px-6 pt-20">
                    <span className="size-28 animate-pulse rounded-full bg-mist" />
                    <span className="mt-6 h-6 w-48 animate-pulse rounded-full bg-mist" />
                    <span className="mt-3 h-4 w-24 animate-pulse rounded-full bg-mist" />
                    <div className="mt-8 flex w-full flex-col items-center gap-3">
                      {[92, 84, 60].map((w) => (
                        <span key={w} className="h-4 animate-pulse rounded-full bg-mist" style={{ width: `${w}%` }} />
                      ))}
                    </div>
                    <div className="mt-9 w-full space-y-3">
                      {[0, 1, 2, 3].map((i) => (
                        <span key={i} className="block h-14 w-full animate-pulse rounded-full bg-mist" />
                      ))}
                    </div>
                  </m.div>
                )}
              </AnimatePresence>
            </PhoneFrame>
            <p className="mt-6 text-center text-xs font-medium text-white/70">AI text can be wrong. It is always checked before publishing.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
