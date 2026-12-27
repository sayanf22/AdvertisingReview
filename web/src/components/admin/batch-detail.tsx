"use client";

import { ArrowLeft, Download, LoaderCircle, Lock, Printer, Search, ShieldAlert, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { formatDate } from "@/lib/admin-store";
import { errorText, saveBlob } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { downloadPrintFile, exportBatch, getBatch, useDebounced, useLoad } from "@/lib/owner-api";
import { PageHead } from "./admin-shell";
import { CardBoard, ViewToggle, type CardView } from "./card-board";
import { isStepUpCancelled, useStepUp } from "./step-up";


/**
 * One batch. Card codes are never on this screen or in any console answer: they exist only in the
 * one-time print file (ZIP with the PDF and CSV), downloadable once within 24 hours after a fresh
 * authenticator code, then deleted on the server. Export (ids and links only) also asks for the code.
 */
export function BatchDetail({ id }: { id: string }) {
  const withStepUp = useStepUp();
  const { data, error: loadError, loading, reload } = useLoad(`batch:${id}`, () => getBatch(id));
  const batch = data?.batch;
  const [view, setView] = useState<CardView>("grid");
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const [confirm, setConfirm] = useState(false);
  const [changes, setChanges] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const fileState = batch?.printFile.state;

  // While the job works on a new batch, check again every few seconds.
  useEffect(() => {
    if (batch?.status !== "generating" && fileState !== "generating") return;
    const t = window.setTimeout(reload, 2500);
    return () => window.clearTimeout(t);
  }, [batch, fileState, reload]);

  if (!batch) {
    if (loading && !loadError) return <p className="py-10 text-center text-sm font-semibold text-slate">Loading…</p>;
    return (
      <div className="rounded-3xl bg-paper p-10 text-center">
        <p className="text-lg font-bold">Batch not found</p>
        <Link href={`${OWNER_BASE}/batches`} className="mt-4 inline-block text-sm font-semibold underline">
          Back to batches
        </Link>
      </div>
    );
  }

  const count = (s: "in_stock" | "sold" | "claim_pending" | "active") => batch.counts[s] ?? 0;

  /** Runs a sensitive action behind the step-up prompt and shows its error. */
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await withStepUp(action);
    } catch (err) {
      if (!isStepUpCancelled(err)) setMessage(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  /** Public list for the shop: ids and links, no card codes. */
  const exportList = () =>
    run(async () => {
      const file = await exportBatch(batch.id);
      saveBlob(file.blob, file.filename);
    });

  /** The only time card codes leave the server. Once; then the file is deleted. */
  const printFile = () =>
    run(async () => {
      const file = await downloadPrintFile(batch.id);
      saveBlob(file.blob, file.filename);
      setConfirm(false);
      reload();
      setChanges((n) => n + 1);
    });

  const printLabel =
    fileState === "ready" ? "Print file (once)" : fileState === "generating" || batch.status === "generating" ? "Preparing print file" : "Print file used";
  const printReady = fileState === "ready";

  return (
    <>
      <Link href={`${OWNER_BASE}/batches`} className="no-print mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink">
        <ArrowLeft className="size-4" /> Batches
      </Link>
      <PageHead title={batch.name} line={`${batch.code} · ${formatDate(batch.createdAt)} · ${batch.size} codes`}>
        <Button variant="secondary" onClick={exportList} disabled={busy}>
          <Download className="size-4" /> Export list
        </Button>
        <Button
          onClick={() => setConfirm(true)}
          disabled={!printReady || busy}
          title={fileState === "downloaded" ? "The print file was already downloaded. If you don't have it, make a new batch." : fileState === "expired" ? "The print file expired after 24 hours. Make a new batch." : undefined}
        >
          {printReady ? <Printer className="size-4" /> : fileState === "generating" ? <LoaderCircle className="size-4 animate-spin" /> : <Lock className="size-4" />} {printLabel}
        </Button>
      </PageHead>

      {message && (
        <p className="no-print mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {message}
        </p>
      )}

      <div className="no-print grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["In stock", count("in_stock")],
            ["Sold", count("sold")],
            ["Waiting approval", count("claim_pending")],
            ["Active", count("active")],
          ] as const
        ).map(([l, v]) => (
          <div key={l} className="rounded-3xl bg-paper p-4 md:p-5">
            <p className="text-xs font-semibold text-slate md:text-sm">{l}</p>
            <p className="mt-2 text-2xl font-extrabold tabular-nums md:text-3xl">{v}</p>
          </div>
        ))}
      </div>

      <p className="no-print mt-4 flex items-center gap-2 rounded-2xl bg-paper px-4 py-3 text-sm font-medium text-graphite">
        <Lock className="size-4 shrink-0" /> Card codes are never shown here. They exist only in the one-time print file, printed under a scratch-off panel.
      </p>

      <div className="no-print mt-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or ID" aria-label="Search cards" className={cn(inputClass, "pl-11")} />
        </div>
        <ViewToggle view={view} onChange={setView} />
      </div>

      <div className="no-print">
        <CardBoard batch={id} q={needle} view={view} refresh={`${batch.status}|${fileState}|${changes}`} onChange={reload} />
      </div>
      <AnimatePresence>
        {confirm && (
          <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="no-print fixed inset-0 z-[60] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm" onClick={() => setConfirm(false)}>
            <m.div
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 10, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="pf-title"
              className="w-full max-w-md rounded-[2rem] bg-paper p-7"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
                  <ShieldAlert className="size-6" />
                </span>
                <button type="button" onClick={() => setConfirm(false)} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
                  <X className="size-5" />
                </button>
              </div>
              <h2 id="pf-title" className="mt-5 text-2xl font-extrabold tracking-tight">
                Download the print file?
              </h2>
              <ul className="mt-3 space-y-1.5 text-sm text-graphite">
                <li>It contains the card code for every card in this batch: a ZIP with a print-ready PDF and a CSV for the print shop.</li>
                <li>You can download it only once. Codes are never shown again.</li>
                <li>Send it straight to the printer, print the codes under a scratch-off panel, then delete your copy.</li>
              </ul>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                <Button variant="secondary" onClick={() => setConfirm(false)}>
                  Cancel
                </Button>
                <Button onClick={printFile} disabled={busy}>
                  {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Printer className="size-4" />} Download print file
                </Button>
              </div>
              {message && (
                <p className="mt-4 text-center text-sm font-semibold" role="alert">
                  {message}
                </p>
              )}
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
}
