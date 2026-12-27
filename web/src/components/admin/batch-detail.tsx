"use client";

import { ArrowLeft, Check, Download, LoaderCircle, PackageCheck, Printer, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { formatDate } from "@/lib/admin-store";
import { errorText, saveBlob } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { downloadPrintFile, exportBatch, getBatch, stockBatch, useDebounced, useLoad, type BatchSummary } from "@/lib/owner-api";
import { PageHead } from "./admin-shell";
import { CardBoard, ViewToggle, type CardView } from "./card-board";
import { isStepUpCancelled, useStepUp } from "./step-up";

/**
 * One batch. The page walks the owner through the three steps from a new batch to cards on the shelf:
 * download the print file (the card fronts and a list of links; nothing secret, so it can be
 * downloaded again), print the cards, mark the batch in stock. Only In stock cards can be set up, and
 * every sign-up request waits for the owner's approval.
 */
export function BatchDetail({ id }: { id: string }) {
  const withStepUp = useStepUp();
  const { data, error: loadError, loading, reload } = useLoad(`batch:${id}`, () => getBatch(id));
  const batch = data?.batch;
  const [view, setView] = useState<CardView>("grid");
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const [changes, setChanges] = useState(0);
  const [busy, setBusy] = useState<"print" | "stock" | "export" | null>(null);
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

  /** Runs an action (behind the authenticator prompt when the server asks for it) and shows its error. */
  const run = async (key: "print" | "stock" | "export", action: () => Promise<void>) => {
    setBusy(key);
    setMessage("");
    try {
      await withStepUp(action);
    } catch (err) {
      if (!isStepUpCancelled(err)) setMessage(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  /** List for the shop: ids, links and statuses. */
  const exportList = () =>
    run("export", async () => {
      const file = await exportBatch(batch.id);
      saveBlob(file.blob, file.filename);
    });

  /** The card fronts for the printer, built on request. */
  const printFile = () =>
    run("print", async () => {
      const file = await downloadPrintFile(batch.id);
      saveBlob(file.blob, file.filename);
      reload();
      setChanges((n) => n + 1);
    });

  const toStock = () =>
    run("stock", async () => {
      await stockBatch(batch.id);
      reload();
      setChanges((n) => n + 1);
    });

  const counts = (s: keyof BatchSummary["counts"]) => batch.counts[s] ?? 0;

  return (
    <>
      <Link href={`${OWNER_BASE}/batches`} className="no-print mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink">
        <ArrowLeft className="size-4" /> Batches
      </Link>
      <PageHead title={batch.name} line={`${batch.code} · ${formatDate(batch.createdAt)} · ${batch.size} cards`}>
        <Button variant="secondary" onClick={() => void exportList()} disabled={busy !== null} title="A list of card IDs, links and statuses">
          {busy === "export" ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />} Export list
        </Button>
      </PageHead>

      {message && (
        <p className="no-print mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {message}
        </p>
      )}

      <Steps batch={batch} busy={busy} onPrint={() => void printFile()} onStock={() => void toStock()} waiting={counts("generated")} />

      <div className="no-print mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Not in stock yet", counts("generated")],
            ["In stock", counts("in_stock") + counts("sold")],
            ["Waiting approval", counts("claim_pending") + counts("approved")],
            ["Active", counts("active")],
          ] as const
        ).map(([l, v]) => (
          <div key={l} className="rounded-3xl bg-paper p-4 md:p-5">
            <p className="text-xs font-semibold text-slate md:text-sm">{l}</p>
            <p className="mt-2 text-2xl font-extrabold tabular-nums md:text-3xl">{v}</p>
          </div>
        ))}
      </div>

      <div className="no-print mt-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or ID" aria-label="Search cards" className={cn(inputClass, "pl-11")} />
        </div>
        <ViewToggle view={view} onChange={setView} />
      </div>

      <div className="no-print">
        <CardBoard
          batch={id}
          q={needle}
          view={view}
          refresh={`${batch.status}|${fileState}|${changes}`}
          onChange={reload}
          pendingHint={{ label: "See the steps at the top", href: "#batch-steps" }}
        />
      </div>
    </>
  );
}

/** From a new batch to cards on the shelf, one step at a time. */
function Steps({ batch, busy, waiting, onPrint, onStock }: { batch: BatchSummary; busy: string | null; waiting: number; onPrint: () => void; onStock: () => void }) {
  const file = batch.printFile.state;
  const generating = batch.status === "generating" || file === "generating";
  const downloaded = file === "downloaded";
  const stocked = downloaded && waiting === 0;
  const lost = file === "failed";
  const at = stocked ? 3 : downloaded ? 2 : 0;

  const steps = [
    {
      title: "Download the print file",
      line: lost
        ? "This batch couldn't be made. Make a new batch."
        : downloaded
          ? "Downloaded. You can download it again at any time."
          : "One file with the front of every card, plus a list of the card links. Send it to your printer.",
      action:
        file === "ready" || file === "downloaded" ? (
          <Button variant={downloaded ? "secondary" : undefined} onClick={onPrint} disabled={busy !== null}>
            {busy === "print" ? <LoaderCircle className="size-4 animate-spin" /> : <Printer className="size-4" />}{" "}
            {downloaded ? "Download again" : "Download print file"}
          </Button>
        ) : generating ? (
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate">
            <LoaderCircle className="size-4 animate-spin" /> Preparing
          </span>
        ) : null,
    },
    {
      title: "Print the cards",
      line: "The printer puts the QR and the card ID on the front. If you add NFC, write each card's NFC link from the list and lock the tag.",
      action: null,
    },
    {
      title: "Mark as in stock",
      line: stocked
        ? "Done. These cards are on the shelf. Whoever has one can scan it and send you a sign-up request."
        : "When the printed cards arrive, mark them in stock. Only cards in stock can be set up, and you approve every request.",
      action:
        downloaded && !stocked ? (
          <Button onClick={onStock} disabled={busy !== null}>
            {busy === "stock" ? <LoaderCircle className="size-4 animate-spin" /> : <PackageCheck className="size-4" />} Mark {waiting} as in stock
          </Button>
        ) : null,
    },
  ];

  return (
    <ol id="batch-steps" className="no-print grid scroll-mt-24 gap-3 lg:grid-cols-3" aria-label="Batch steps">
      {steps.map((s, i) => {
        const done = i < at || (i === 2 && stocked);
        const current = !done && !lost && (i === at || (i === 1 && downloaded && !stocked));
        return (
          <li key={s.title} className={cn("flex flex-col rounded-3xl bg-paper p-5", current && "ring-2 ring-ink")} aria-current={current ? "step" : undefined}>
            <div className="flex items-center gap-3">
              <span className={cn("grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold", done ? "bg-ink text-paper" : "bg-mist")}>
                {done ? <Check className="size-4" strokeWidth={3} /> : i + 1}
              </span>
              <h2 className="text-base font-bold">{s.title}</h2>
            </div>
            <p className="mt-2 flex-1 text-sm text-graphite">{s.line}</p>
            {s.action && <div className="mt-4">{s.action}</div>}
          </li>
        );
      })}
    </ol>
  );
}
