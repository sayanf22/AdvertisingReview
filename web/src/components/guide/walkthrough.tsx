"use client";
import { ChevronLeft, ChevronRight, ListOrdered, Pause, Play, RotateCcw } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import type { GuideShot, GuideStep } from "@/lib/guide/types";

/**
 * A step-by-step demo that plays like a video, built from real screenshots of the app: the screen fades
 * in, a pointer glides to the button and taps it, small buttons on a computer screen are zoomed in, and
 * each step has a short instruction and a plain explanation. A timeline lets you drag or click to any
 * moment; play, pause, previous and next work at any time. Everything is drawn from the playback time,
 * so scrubbing shows exactly what playing would.
 */

/** Long enough to read both lines and watch the tap. */
function duration(step: GuideStep) {
  const words = `${step.caption} ${step.detail ?? ""}`.trim().split(/\s+/).length;
  return Math.min(13_000, Math.max(4_500, 2_600 + words * 260));
}

const FADE = 450;
const MOVE_FROM = 350;
const MOVE_TO = 1_350;
const TAP = 1_450;
const ZOOM_IN = 1_700;
const ZOOM_TIME = 1_100;
const ZOOM_OUT = 700;

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const mmss = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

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

const centre = (s?: GuideShot) => (s?.target ? { x: s.target.x + s.target.w / 2, y: s.target.y + s.target.h / 2 } : null);

export function Walkthrough({
  steps,
  start = 0,
  whoLabel,
  chapters = false,
}: {
  steps: GuideStep[];
  start?: number;
  whoLabel?: (who: string) => string;
  /** Show the numbered list of every step under the player ("open": shown at first). */
  chapters?: boolean | "open";
}) {
  const still = !!useReducedMotion();
  const wide = useWide();
  const lengths = useMemo(() => steps.map(duration), [steps]);
  const starts = useMemo(() => lengths.reduce<number[]>((acc, _, i) => [...acc, i === 0 ? 0 : acc[i - 1]! + lengths[i - 1]!], []), [lengths]);
  const total = lengths.reduce((a, b) => a + b, 0);
  const first = Math.min(Math.max(start, 0), Math.max(steps.length - 1, 0));

  const [time, setTime] = useState(() => starts[first] ?? 0);
  const [playing, setPlaying] = useState(!still);
  const [dragging, setDragging] = useState(false);
  const [listOpen, setListOpen] = useState(chapters === "open");
  const track = useRef<HTMLDivElement>(null);

  const ended = time >= total;
  const running = playing && !ended && !dragging && !still;

  // Playback clock.
  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      setTime((t) => Math.min(total, t + dt));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, total]);

  const index = useMemo(() => {
    if (ended) return steps.length - 1;
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1]! <= time) i++;
    return i;
  }, [ended, starts, steps.length, time]);

  // Every screen is loaded up front, so the next one is never blank.
  useEffect(() => {
    for (const s of steps) {
      const image = new Image();
      image.src = (wide ? (s.d ?? s.m) : s.m).src;
    }
  }, [steps, wide]);

  const seekStep = useCallback(
    (i: number) => {
      const n = Math.min(Math.max(i, 0), steps.length - 1);
      // Land just after the pointer has tapped, so the step is clear even when paused.
      setTime(starts[n]! + (still ? lengths[n]! - 1 : 0));
    },
    [lengths, starts, steps.length, still],
  );

  const seekAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box) return;
    setTime(clamp((clientX - box.left) / box.width) * total);
  };

  const step = steps[index];
  if (!step) return <p className="rounded-2xl bg-mist px-4 py-6 text-center text-sm font-semibold text-slate">The demo isn&apos;t ready yet.</p>;

  const pick = (s?: GuideStep) => (s ? (wide ? (s.d ?? s.m) : s.m) : undefined);
  const shot = pick(step)!;
  const prev = pick(steps[index - 1]);
  // In reduced-motion mode every step is shown in its finished state.
  const local = still ? lengths[index]! : time - starts[index]!;
  const left = lengths[index]! - local;

  const fadeIn = still ? 1 : clamp(local / FADE);
  const target = centre(shot);
  const from = (prev && prev.w === shot.w && centre(prev)) || { x: 0.82, y: 0.92 };
  const move = ease((local - MOVE_FROM) / (MOVE_TO - MOVE_FROM));
  const pointer = target && { x: from.x + (target.x - from.x) * move, y: from.y + (target.y - from.y) * move };
  const press = local > TAP && local < TAP + 260 ? 0.78 : 1;
  const ripple = clamp((local - TAP) / 900);
  const ring = clamp((local - MOVE_TO) / 300);
  // Computer screenshots are wide and their buttons small: zoom towards the button, then back out.
  const zoomable = !!shot.target && shot.w >= 700 && wide;
  const zoom = zoomable ? 1 + 0.45 * ease((local - ZOOM_IN) / ZOOM_TIME) * (1 - ease((ZOOM_OUT - left) / ZOOM_OUT)) : 1;
  const origin = target ? `${target.x * 100}% ${target.y * 100}%` : "50% 50%";

  const toggle = () => {
    if (ended) {
      setTime(0);
      setPlaying(true);
      return;
    }
    if (still) return;
    setPlaying((p) => !p);
  };

  const phone = shot.w < 700;
  const progress = total ? time / total : 0;

  return (
    <div
      role="group"
      aria-label="Step by step demo"
      onKeyDown={(e) => {
        if (e.target instanceof HTMLElement && e.target.closest("[role=slider]")) return;
        if (e.key === "ArrowRight") seekStep(index + 1);
        if (e.key === "ArrowLeft") seekStep(index - 1);
      }}
    >
      <div className="min-h-[7.5rem] md:min-h-[6.5rem]" aria-live="polite">
        <p className="flex flex-wrap items-center gap-2 text-xs font-bold tracking-wide text-slate uppercase">
          Step {index + 1} of {steps.length}
          {whoLabel && <span className="rounded-full bg-ink px-2 py-0.5 tracking-normal text-paper normal-case">{whoLabel(step.who)}</span>}
        </p>
        <p className="mt-1.5 text-base leading-snug font-bold md:text-lg">{step.caption}</p>
        {step.detail && <p className="mt-1 text-sm leading-relaxed text-graphite md:text-[0.9375rem]">{step.detail}</p>}
      </div>

      <div className="mt-3 flex justify-center">
        <div
          className={cn("relative overflow-hidden border-ink bg-paper", phone ? "rounded-[2rem] border-[6px]" : "rounded-2xl border-[3px]")}
          // Sized by the screen's shape and never taller than the window, so it fits any phone.
          style={{ aspectRatio: `${shot.w} / ${shot.h}`, width: `min(100%, calc(${phone ? 56 : 62}dvh * ${shot.w / shot.h}))` }}
          onClick={toggle}
        >
          <div className="absolute inset-0" style={{ transform: `scale(${zoom})`, transformOrigin: origin }}>
            {prev && fadeIn < 1 && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={prev.src} alt="" aria-hidden className="absolute inset-0 size-full object-cover" />
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shot.src} alt={step.caption} className="absolute inset-0 size-full object-cover" style={{ opacity: fadeIn }} />
            {shot.target && ring > 0 && (
              <span
                aria-hidden
                className="pointer-events-none absolute rounded-xl ring-[3px] ring-[#2563eb]"
                style={{ left: `${shot.target.x * 100}%`, top: `${shot.target.y * 100}%`, width: `${shot.target.w * 100}%`, height: `${shot.target.h * 100}%`, opacity: ring }}
              />
            )}
            {pointer && (
              <span aria-hidden className="pointer-events-none absolute z-10" style={{ left: `${pointer.x * 100}%`, top: `${pointer.y * 100}%`, opacity: fadeIn }}>
                {!still && ripple > 0 && ripple < 1 && (
                  <span className="absolute block size-12 rounded-full bg-[#2563eb]" style={{ left: -24, top: -24, opacity: 0.5 * (1 - ripple), transform: `scale(${0.3 + ripple * 1.5})` }} />
                )}
                <span
                  className="absolute block size-6 rounded-full border-[3px] border-white bg-[#2563eb] shadow-[0_4px_14px_rgb(0_0_0/0.35)] transition-transform duration-150"
                  style={{ left: -12, top: -12, transform: `scale(${press / Math.max(zoom, 1)})` }}
                />
              </span>
            )}
          </div>
          {!running && !dragging && (
            <span aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
              <span className="grid size-16 place-items-center rounded-full bg-ink/75 text-paper shadow-lg">
                {ended ? <RotateCcw className="size-7" /> : <Play className="ml-1 size-7" />}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Timeline: drag or click anywhere; the marks are where each step starts. */}
      <div className="mt-4 flex items-center gap-3">
        <span className="w-10 text-right text-xs font-semibold text-slate tabular-nums">{mmss(time)}</span>
        <div
          ref={track}
          role="slider"
          tabIndex={0}
          aria-label="Demo timeline"
          aria-valuemin={0}
          aria-valuemax={Math.round(total / 1000)}
          aria-valuenow={Math.round(time / 1000)}
          aria-valuetext={`Step ${index + 1} of ${steps.length}: ${step.caption}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            seekAt(e.clientX);
          }}
          onPointerMove={(e) => dragging && seekAt(e.clientX)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={(e) => {
            const to: Record<string, number> = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: steps.length - 1 };
            if (!(e.key in to)) return;
            e.preventDefault();
            seekStep(to[e.key]!);
          }}
          className="group relative h-8 flex-1 cursor-pointer touch-none rounded-full outline-offset-4 focus-visible:outline-2 focus-visible:outline-ink"
        >
          <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-cloud">
            <span className="block h-full bg-ink" style={{ width: `${progress * 100}%` }} />
          </span>
          {starts.slice(1).map((s, i) => (
            <span key={i} aria-hidden className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded-full bg-paper" style={{ left: `${(s / total) * 100}%` }} />
          ))}
          <span
            aria-hidden
            className={cn("absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-paper bg-ink shadow-md transition-transform", dragging && "scale-125")}
            style={{ left: `${progress * 100}%` }}
          />
        </div>
        <span className="w-10 text-xs font-semibold text-slate tabular-nums">{mmss(total)}</span>
      </div>

      <div className="mt-3 flex items-center justify-center gap-3">
        <button type="button" onClick={() => seekStep(index - 1)} disabled={index === 0} aria-label="Previous step" className="grid size-12 place-items-center rounded-full border border-line bg-paper disabled:opacity-40">
          <ChevronLeft className="size-5" />
        </button>
        <button type="button" onClick={toggle} className="inline-flex h-12 min-w-36 items-center justify-center gap-2 rounded-full bg-ink px-6 text-sm font-bold text-paper">
          {ended ? <RotateCcw className="size-4" /> : running ? <Pause className="size-4" /> : <Play className="size-4" />}
          {ended ? "Watch again" : running ? "Pause" : "Play"}
        </button>
        <button type="button" onClick={() => seekStep(index + 1)} disabled={index === steps.length - 1} aria-label="Next step" className="grid size-12 place-items-center rounded-full border border-line bg-paper disabled:opacity-40">
          <ChevronRight className="size-5" />
        </button>
      </div>

      {chapters && (
        <div className="mt-5">
          <button
            type="button"
            onClick={() => setListOpen((o) => !o)}
            aria-expanded={listOpen}
            className="mx-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold hover:bg-mist"
          >
            <ListOrdered className="size-4" /> {listOpen ? "Hide all steps" : `All ${steps.length} steps`}
          </button>
          {listOpen && (
            <ol className="mt-3 grid gap-2 md:grid-cols-2">
              {steps.map((s, i) => (
                <li key={`${s.key}-${i}`}>
                  <button
                    type="button"
                    onClick={() => {
                      seekStep(i);
                      setPlaying(!still);
                    }}
                    aria-current={i === index ? "step" : undefined}
                    className={cn("flex w-full gap-3 rounded-2xl border p-3 text-left transition-colors", i === index ? "border-ink bg-mist" : "border-line hover:border-ink")}
                  >
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold", i === index ? "bg-ink text-paper" : "bg-mist")}>{i + 1}</span>
                    <span className="min-w-0 text-sm">
                      {whoLabel && <span className="block text-[11px] font-bold tracking-wide text-slate uppercase">{whoLabel(s.who)}</span>}
                      <span className="block font-semibold">{s.caption}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
