"use client";
import { ArrowRight, Check, LoaderCircle, Plus, Printer, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { errorText, saveBlob } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { qrUrl } from "@/lib/codes";
import { downloadPrintFile, getBatch, type BatchSummary } from "@/lib/owner-api";
import { isStepUpCancelled, useStepUp } from "./step-up";

const presets = [25, 50, 100, 500];
/** Plan section 7: a batch is up to 5,000 codes, made by a background job. */
const MAX = 5000;

type Created = { id: string; code: string };

export function GenerateBatchButton({ onCreate }: { onCreate: (name: string, count: number) => Promise<Created> }) {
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

/**
 * POST /api/owner/batches starts a background job that creates the ids and card codes (only HMACs are
 * stored) and builds the one-time print file; this dialog polls the batch until it is ready, then offers
 * the download. Generating asks for the authenticator code once (step-up, valid 10 minutes), which also
 * covers the download straight after.
 */
function Dialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string, count: number) => Promise<Created> }) {
  const id = useId();
  const withStepUp = useStepUp();
  const [name, setName] = useState("");
  const [count, setCount] = useState(50);
  const [phase, setPhase] = useState<"form" | "working" | "done" | "failed">("form");
  const [progress, setProgress] = useState(0);
  const [created, setCreated] = useState<Created | null>(null);
  const [batch, setBatch] = useState<BatchSummary | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Progress bar while the job runs (it can't know the exact count): eases towards 90 % until done.
  useEffect(() => {
    if (phase !== "working") return;
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      setProgress(0.9 * (1 - Math.exp(-(t - start) / 2500)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // Poll the batch until its print file is ready (or the job failed).
  useEffect(() => {
    if (phase !== "working" || !created) return;
    let live = true;
    let timer = 0;
    const poll = async () => {
      try {
        const { batch: b } = await getBatch(created.id);
        if (!live) return;
        if (b.status === "failed" || b.printFile.state === "failed") {
          setPhase("failed");
          return;
        }
        if (b.status === "ready" && b.printFile.state !== "generating") {
          setBatch(b);
          setProgress(1);
          setPhase("done");
          return;
        }
      } catch {
        /* keep polling: the job may still be starting */
      }
      if (live) timer = window.setTimeout(poll, 800);
    };
    timer = window.setTimeout(poll, 600);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [phase, created]);

  const valid = name.trim().length > 0 && name.trim().length <= 60 && count >= 1 && count <= MAX;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      setCreated(await withStepUp(() => onCreate(name.trim(), count)));
      setPhase("working");
    } catch (err) {
      if (!isStepUpCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  /** The only time card codes leave the server. Once; then the file is deleted. */
  const download = async () => {
    if (!batch || busy) return;
    setBusy(true);
    setError("");
    try {
      const file = await withStepUp(() => downloadPrintFile(batch.id));
      saveBlob(file.blob, file.filename);
      setSaved(true);
    } catch (err) {
      if (!isStepUpCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const preview = batch?.preview ?? [];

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
        className="max-h-dvh w-full overflow-y-auto rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between">
          <h2 id={`${id}-title`} className="text-2xl font-extrabold tracking-tight">
            {phase === "done" ? "Batch ready" : phase === "failed" ? "Batch failed" : "Generate batch"}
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
              <Input id={`${id}-name`} value={name} autoFocus maxLength={60} placeholder="e.g. January market" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="How many codes" htmlFor={`${id}-count`} hint={`Up to ${MAX.toLocaleString("en-IN")}`}>
              <Input id={`${id}-count`} type="number" min={1} max={MAX} value={count} onChange={(e) => setCount(Number(e.target.value))} />
              <div className="flex flex-wrap gap-2 pt-1">
                {presets.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCount(p)}
                    className={cn("rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors", count === p ? "border-ink bg-ink text-paper" : "border-line hover:border-ink")}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </Field>
            <p className="rounded-2xl bg-mist px-4 py-3 text-sm text-graphite">
              Each card gets its own secret card code. You&apos;ll be asked for the code from your authenticator app once, then you can download the print file.
            </p>
            {error && (
              <p className="text-sm font-semibold" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" className="w-full" disabled={!valid || busy}>
              {busy ? <LoaderCircle className="size-5 animate-spin" /> : `Generate ${count > 0 ? count : ""} codes`}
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
              <span className="text-sm font-bold tabular-nums">{count.toLocaleString("en-IN")} codes</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-cloud">
              <span className="block h-full rounded-full bg-ink" style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
        )}

        {phase === "failed" && (
          <p className="mt-6 rounded-2xl bg-mist p-4 text-sm font-semibold" role="alert">
            This batch couldn&apos;t be generated. Close this and try again.
          </p>
        )}

        {phase === "done" && batch && (
          <m.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
            <div className="flex items-center gap-3 rounded-2xl bg-mist p-4">
              <span className="grid size-10 place-items-center rounded-full bg-ink text-paper">
                <Check className="size-5" strokeWidth={3} />
              </span>
              <div>
                <p className="text-sm font-bold">{batch.size} codes created</p>
                <p className="text-xs text-slate">
                  {batch.name} · {batch.code}
                </p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2">
              {preview.map((pid, i) => (
                <m.div key={pid} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: i * 0.04 }} className="rounded-xl border border-line p-1.5">
                  <Qr value={qrUrl(pid)} className="w-full" />
                </m.div>
              ))}
            </div>
            {saved ? (
              <p className="mt-6 flex items-center gap-2 rounded-2xl bg-mist px-4 py-3 text-sm font-semibold" role="status">
                <Check className="size-4 shrink-0" strokeWidth={3} /> Print file downloaded. Send it straight to your printer, then delete your copy.
              </p>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void download()}
                  disabled={busy}
                  className="mt-6 flex h-13 w-full items-center justify-center gap-2 rounded-full bg-ink text-base font-semibold text-paper hover:bg-graphite disabled:opacity-50"
                >
                  {busy ? <LoaderCircle className="size-5 animate-spin" /> : <Printer className="size-5" />} Download print file
                </button>
                <p className="mt-2 text-center text-xs font-medium text-slate">It has every card&apos;s secret code and downloads only once.</p>
              </>
            )}
            {error && (
              <p className="mt-3 text-center text-sm font-semibold" role="alert">
                {error}
              </p>
            )}
            <Link
              href={`${OWNER_BASE}/batches/${batch.id}`}
              className="mt-3 flex h-13 w-full items-center justify-center gap-2 rounded-full border border-line text-base font-semibold hover:border-ink"
            >
              Open batch <ArrowRight className="size-4" />
            </Link>
          </m.div>
        )}
      </m.div>
    </m.div>
  );
}
