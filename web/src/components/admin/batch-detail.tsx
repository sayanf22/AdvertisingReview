"use client";

import { ArrowLeft, Download, LayoutGrid, LoaderCircle, Lock, Printer, RefreshCw, Rows3, Search, ShieldAlert, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { formatDate, useCodes } from "@/lib/admin-store";
import { errorText, saveBlob } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId, qrUrl } from "@/lib/codes";
import { downloadPrintFile, exportBatch, getBatch, reissueCodes, useDebounced, useLoad } from "@/lib/owner-api";
import { PageHead } from "./admin-shell";
import { CodeActions } from "./code-row-actions";
import { StatusBadge } from "./status-badge";
import { isStepUpCancelled, useStepUp } from "./step-up";

type Confirm = "print" | "reissue" | null;

/**
 * One batch. Card codes are never on this screen or in any console answer: they exist only in the
 * one-time print file (ZIP with the PDF and CSV), downloadable once within 24 hours after a fresh
 * authenticator code, then deleted on the server. Export (ids and links only) and re-issue also ask
 * for the code.
 */
export function BatchDetail({ id }: { id: string }) {
  const withStepUp = useStepUp();
  const { data, error: loadError, loading, reload } = useLoad(`batch:${id}`, () => getBatch(id));
  const batch = data?.batch;
  const [view, setView] = useState<"grid" | "list">("grid");
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const list = useCodes({ batch: id, q: needle });
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const fileState = batch?.printFile.state;

  // While the job works (new batch or re-issue), check again every few seconds.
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
      setConfirm(null);
      reload();
      list.reload();
    });

  const reissue = () =>
    run(async () => {
      await reissueCodes(batch.id);
      setConfirm(null);
      reload();
    });

  const printLabel =
    fileState === "ready" ? "Print file (once)" : fileState === "generating" || batch.status === "generating" ? "Preparing print file" : "Print file used";
  const printReady = fileState === "ready";
  const canReissue = fileState === "downloaded" || fileState === "expired" || fileState === "failed";

  return (
    <>
      <Link href={`${OWNER_BASE}/batches`} className="no-print mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink">
        <ArrowLeft className="size-4" /> Batches
      </Link>
      <PageHead title={batch.name} line={`${batch.code} · ${formatDate(batch.createdAt)} · ${batch.size} codes`}>
        <Button variant="secondary" onClick={exportList} disabled={busy}>
          <Download className="size-4" /> Export list
        </Button>
        {canReissue && (
          <Button variant="secondary" onClick={() => setConfirm("reissue")} disabled={busy}>
            <RefreshCw className="size-4" /> Re-issue card codes
          </Button>
        )}
        <Button
          onClick={() => setConfirm("print")}
          disabled={!printReady || busy}
          title={fileState === "downloaded" ? "The print file was already downloaded" : fileState === "expired" ? "The print file expired after 24 hours" : undefined}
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
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search QR ID" aria-label="Search QR ID" className={cn(inputClass, "pl-11 font-mono")} />
        </div>
        <div className="inline-flex rounded-full border border-line bg-paper p-1" role="group" aria-label="View">
          {(
            [
              ["grid", LayoutGrid],
              ["list", Rows3],
            ] as const
          ).map(([v, Icon]) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              aria-pressed={view === v}
              aria-label={`${v} view`}
              className={cn("grid size-10 place-items-center rounded-full transition-colors", view === v ? "bg-ink text-paper" : "text-graphite hover:text-ink")}
            >
              <Icon className="size-4" />
            </button>
          ))}
        </div>
      </div>

      <div className="no-print mt-4">
        {view === "grid" ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {list.codes.map((c) => (
              <div key={c.publicId} className="flex flex-col rounded-3xl bg-paper p-4">
                <Qr value={qrUrl(c.publicId)} className="w-full" />
                <p className="mt-3 truncate font-mono text-[11px] font-bold">{formatId(c.publicId)}</p>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <StatusBadge status={c.status} className="px-2 text-[0.625rem]" />
                  <CodeActions id={c.publicId} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-3xl bg-paper">
            <table className="w-full min-w-[38rem] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs font-semibold text-slate">
                  <th className="px-5 py-4">QR</th>
                  <th className="px-3 py-4">Printed ID</th>
                  <th className="px-3 py-4">Status</th>
                  <th className="px-3 py-4">Page</th>
                  <th className="px-5 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.codes.map((c) => (
                  <tr key={c.publicId} className="transition-colors hover:bg-mist/60">
                    <td className="px-5 py-3">
                      <Qr value={qrUrl(c.publicId)} className="size-10" />
                    </td>
                    <td className="px-3 py-3 font-mono font-semibold">{formatId(c.publicId)}</td>
                    <td className="px-3 py-3">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="px-3 py-3 font-medium">
                      {c.slug && c.account ? (
                        <Link href={`/p/${c.slug}`} className="hover:underline">
                          {c.account.businessName || c.slug}
                        </Link>
                      ) : (
                        <span className="text-slate">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <CodeActions id={c.publicId} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!list.loading && list.codes.length === 0 && <p className="py-10 text-center text-sm font-semibold text-slate">No codes match.</p>}
        {list.codes.length < list.total && (
          <div className="mt-5 flex justify-center">
            <Button variant="secondary" onClick={() => void list.more()} disabled={list.busy}>
              Show more · {list.total - list.codes.length} left
            </Button>
          </div>
        )}
      </div>

      <AnimatePresence>
        {confirm && (
          <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="no-print fixed inset-0 z-[60] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm" onClick={() => setConfirm(null)}>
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
                <button type="button" onClick={() => setConfirm(null)} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
                  <X className="size-5" />
                </button>
              </div>
              {confirm === "print" ? (
                <>
                  <h2 id="pf-title" className="mt-5 text-2xl font-extrabold tracking-tight">
                    Download the print file?
                  </h2>
                  <ul className="mt-3 space-y-1.5 text-sm text-graphite">
                    <li>It contains the card code for every card in this batch: a ZIP with a print-ready PDF and a CSV for the print shop.</li>
                    <li>You can download it only once. Codes are never shown again.</li>
                    <li>Send it straight to the printer, print the codes under a scratch-off panel, then delete your copy.</li>
                  </ul>
                  <div className="mt-6 grid gap-2 sm:grid-cols-2">
                    <Button variant="secondary" onClick={() => setConfirm(null)}>
                      Cancel
                    </Button>
                    <Button onClick={printFile} disabled={busy}>
                      {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Printer className="size-4" />} Download print file
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <h2 id="pf-title" className="mt-5 text-2xl font-extrabold tracking-tight">
                    Re-issue card codes?
                  </h2>
                  <ul className="mt-3 space-y-1.5 text-sm text-graphite">
                    <li>Every card in this batch that isn&apos;t sold yet gets a new card code. The old codes stop working.</li>
                    <li>A new one-time print file is made. Print the new codes before these cards are sold.</li>
                    <li>Sold and set-up cards keep their codes.</li>
                  </ul>
                  <div className="mt-6 grid gap-2 sm:grid-cols-2">
                    <Button variant="secondary" onClick={() => setConfirm(null)}>
                      Cancel
                    </Button>
                    <Button onClick={reissue} disabled={busy}>
                      {busy ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Re-issue codes
                    </Button>
                  </div>
                </>
              )}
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
