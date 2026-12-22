"use client";

import { ArrowRight, Check, Plus, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { OWNER_BASE } from "@/lib/brand";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { cn } from "@/lib/cn";
import { codesForBatch, qrUrl } from "@/lib/codes";
import type { Batch } from "@/lib/types";

const presets = [25, 50, 100, 500];
const MAX = 1000;

export function GenerateBatchButton({ onCreate }: { onCreate: (name: string, count: number) => Batch }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" /> Generate batch
      </Button>
      <AnimatePresence>{open && <Dialog onClose={() => setOpen(false)} onCreate={onCreate} />}</AnimatePresence>
    </>
  );
}

function Dialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string, count: number) => Batch }) {
  const id = useId();
  const [name, setName] = useState("");
  const [count, setCount] = useState(50);
  const [phase, setPhase] = useState<"form" | "working" | "done">("form");
  const [progress, setProgress] = useState(0);
  const [batch, setBatch] = useState<Batch | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (phase !== "working") return;
    const start = performance.now();
    const duration = 1600;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      setProgress(p);
      if (p < 1) raf = requestAnimationFrame(tick);
      else setPhase("done");
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  const valid = name.trim().length > 0 && count >= 1 && count <= MAX;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBatch(onCreate(name.trim(), count));
    setPhase("working");
  };

  const preview = batch ? codesForBatch({ id: batch.id, count: Math.min(batch.count, 8) }) : [];

  return (
    <m.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[60] grid place-items-end bg-ink/50 backdrop-blur-sm sm:place-items-center sm:p-4"
      onClick={phase === "working" ? undefined : onClose}
    >
      <m.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 30, opacity: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="w-full rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between">
          <h2 id={`${id}-title`} className="text-2xl font-extrabold tracking-tight">
            {phase === "done" ? "Batch ready" : "Generate batch"}
          </h2>
          {phase !== "working" && (
            <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
              <X className="size-5" />
            </button>
          )}
        </div>

        {phase === "form" && (
          <form onSubmit={submit} className="mt-6 space-y-6">
            <Field label="Batch name" htmlFor={`${id}-name`}>
              <Input
                id={`${id}-name`}
                value={name}
                autoFocus
                placeholder="e.g. January market"
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="How many codes" htmlFor={`${id}-count`} hint={`Up to ${MAX}`}>
              <Input
                id={`${id}-count`}
                type="number"
                min={1}
                max={MAX}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              />
              <div className="flex flex-wrap gap-2 pt-1">
                {presets.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCount(p)}
                    className={cn(
                      "rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors",
                      count === p ? "border-ink bg-ink text-paper" : "border-line hover:border-ink",
                    )}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </Field>
            <p className="rounded-2xl bg-mist px-4 py-3 text-sm text-graphite">
              Each card gets its own secret card code.
            </p>
            <Button type="submit" size="lg" className="w-full" disabled={!valid}>
              Generate {count > 0 ? count : ""} codes
            </Button>
          </form>
        )}

        {phase === "working" && (
          <div className="mt-8 pb-2">
            <div className="grid grid-cols-6 gap-2">
              {Array.from({ length: 12 }).map((_, i) => (
                <m.span
                  key={i}
                  initial={{ opacity: 0, scale: 0.4 }}
                  animate={{ opacity: progress * 12 > i ? 1 : 0.15, scale: progress * 12 > i ? 1 : 0.8 }}
                  className="aspect-square rounded-lg bg-ink"
                />
              ))}
            </div>
            <div className="mt-6 flex items-baseline justify-between">
              <span className="text-sm font-semibold">Generating</span>
              <span className="text-sm font-bold tabular-nums">
                {Math.round(progress * (batch?.count ?? 0))} / {batch?.count}
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-cloud">
              <span className="block h-full rounded-full bg-ink" style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
        )}

        {phase === "done" && batch && (
          <m.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
            <div className="flex items-center gap-3 rounded-2xl bg-mist p-4">
              <span className="grid size-10 place-items-center rounded-full bg-ink text-paper">
                <Check className="size-5" strokeWidth={3} />
              </span>
              <div>
                <p className="text-sm font-bold">{batch.count} codes created</p>
                <p className="text-xs text-slate">
                  {batch.name} · {batch.id}
                </p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2">
              {preview.map((c, i) => (
                <m.div
                  key={c.id}
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: i * 0.04 }}
                  className="rounded-xl border border-line p-1.5"
                >
                  <Qr value={qrUrl(c.id)} className="w-full" />
                </m.div>
              ))}
            </div>
            <Link
              href={`${OWNER_BASE}/batches/${batch.id}`}
              className="mt-6 flex h-13 w-full items-center justify-center gap-2 rounded-full bg-ink text-base font-semibold text-paper hover:bg-graphite"
            >
              Open batch <ArrowRight className="size-4" />
            </Link>
          </m.div>
        )}
      </m.div>
    </m.div>
  );
}
