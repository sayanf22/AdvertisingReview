"use client";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import type { GuideStep } from "@/lib/guide/types";

/** Long enough to read the sentence and see the tap. */
const duration = (caption: string) => Math.max(4200, 2000 + caption.length * 55);

function useWide() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(min-width: 768px)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(min-width: 768px)").matches,
    () => false,
  );
}

/**
 * A step-by-step demo that plays like a video: the real screen, a finger that moves to the button and
 * taps it, and one sentence per step. Play, pause, go back or forward at any time.
 */
export function Walkthrough({ steps, start = 0, whoLabel }: { steps: GuideStep[]; start?: number; whoLabel?: (who: string) => string }) {
  const still = !!useReducedMotion();
  const wide = useWide();
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), Math.max(steps.length - 1, 0)));
  const [playing, setPlaying] = useState(true);
  const step = steps[index];
  const last = index === steps.length - 1;
  const running = playing && !still && !last;

  useEffect(() => {
    if (!running || !step) return;
    const t = window.setTimeout(() => setIndex((i) => Math.min(i + 1, steps.length - 1)), duration(step.caption));
    return () => window.clearTimeout(t);
  }, [running, step, steps.length, index]);

  // Load the next screen before it is shown.
  useEffect(() => {
    const next = steps[index + 1];
    if (!next) return;
    const image = new Image();
    image.src = (wide ? (next.d ?? next.m) : next.m).src;
  }, [index, steps, wide]);

  if (!step) return <p className="rounded-2xl bg-mist px-4 py-6 text-center text-sm font-semibold text-slate">The demo isn&apos;t ready yet.</p>;

  const shot = wide ? (step.d ?? step.m) : step.m;
  const spot = shot.target;
  const at = spot ? { left: `${(spot.x + spot.w / 2) * 100}%`, top: `${(spot.y + spot.h / 2) * 100}%` } : { left: "88%", top: "94%" };
  const go = (i: number) => {
    setIndex(Math.min(Math.max(i, 0), steps.length - 1));
    setPlaying(false);
  };

  return (
    <div
      role="group"
      aria-label="Step by step demo"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(index + 1);
        if (e.key === "ArrowLeft") go(index - 1);
      }}
    >
      <div className="min-h-[4.5rem]" aria-live="polite">
        <p className="text-xs font-bold tracking-wide text-slate uppercase">
          Step {index + 1} of {steps.length}
          {whoLabel && <span className="ml-2 rounded-full bg-ink px-2 py-0.5 tracking-normal text-paper normal-case">{whoLabel(step.who)}</span>}
        </p>
        <p className="mt-1.5 text-base leading-snug font-bold md:text-lg">{step.caption}</p>
      </div>

      <div className="mt-3 flex justify-center">
        <div
          className={cn("relative overflow-hidden border-ink bg-paper", shot.w < 700 ? "rounded-[2rem] border-[6px]" : "rounded-2xl border-[3px]")}
          // Sized by the screen's shape, never taller than the window.
          style={{ aspectRatio: `${shot.w} / ${shot.h}`, width: `min(100%, calc(60dvh * ${shot.w / shot.h}))` }}
        >
          <m.img key={shot.src} src={shot.src} alt={step.caption} initial={{ opacity: still ? 1 : 0.2 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }} className="absolute inset-0 size-full object-cover" />
          {spot && (
            <m.span
              key={`${shot.src}-spot`}
              aria-hidden
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: still ? 0 : 0.9 }}
              className="pointer-events-none absolute rounded-xl ring-[3px] ring-[#2563eb]"
              style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${spot.w * 100}%`, height: `${spot.h * 100}%` }}
            />
          )}
          {spot && (
            <m.span aria-hidden className="pointer-events-none absolute z-10" initial={false} animate={at} transition={still ? { duration: 0 } : { type: "spring", stiffness: 90, damping: 18 }}>
              {!still && (
                <m.span
                  key={`${index}-ripple`}
                  className="absolute -top-5 -left-5 block size-10 rounded-full bg-[#2563eb]"
                  initial={{ scale: 0.2, opacity: 0 }}
                  animate={{ scale: [0.2, 1.6], opacity: [0.55, 0] }}
                  transition={{ delay: 1, duration: 0.9, repeat: Infinity, repeatDelay: 0.6 }}
                />
              )}
              <span className="absolute -top-3 -left-3 block size-6 rounded-full border-[3px] border-white bg-[#2563eb] shadow-lg" />
            </m.span>
          )}
        </div>
      </div>

      <div className="mt-4 flex gap-1" aria-hidden>
        {steps.map((s, i) => (
          <button key={`${s.key}-${i}`} type="button" tabIndex={-1} onClick={() => go(i)} className="group h-4 min-w-0 flex-1 py-1.5">
            <span className={cn("block h-1 overflow-hidden rounded-full", i < index ? "bg-ink" : "bg-cloud group-hover:bg-steel")}>
              {i === index &&
                (running ? (
                  <m.span key={`${index}-fill`} className="block h-full bg-ink" initial={{ width: "0%" }} animate={{ width: "100%" }} transition={{ duration: duration(s.caption) / 1000, ease: "linear" }} />
                ) : (
                  <span className="block h-full bg-ink" />
                ))}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-center gap-3">
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous step" className="grid size-12 place-items-center rounded-full border border-line bg-paper disabled:opacity-40">
          <ChevronLeft className="size-5" />
        </button>
        <button
          type="button"
          onClick={() => {
            if (last) {
              setIndex(0);
              setPlaying(true);
            } else setPlaying(!still && !playing);
          }}
          className="inline-flex h-12 min-w-36 items-center justify-center gap-2 rounded-full bg-ink px-6 text-sm font-bold text-paper"
        >
          {last ? <RotateCcw className="size-4" /> : running ? <Pause className="size-4" /> : <Play className="size-4" />}
          {last ? "Watch again" : running ? "Pause" : "Play"}
        </button>
        <button type="button" onClick={() => go(index + 1)} disabled={last} aria-label="Next step" className="grid size-12 place-items-center rounded-full border border-line bg-paper disabled:opacity-40">
          <ChevronRight className="size-5" />
        </button>
      </div>
    </div>
  );
}
