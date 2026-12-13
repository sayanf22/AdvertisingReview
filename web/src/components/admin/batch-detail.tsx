"use client";

import { ArrowLeft, Download, LayoutGrid, Lock, Printer, Rows3, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { codesFor, downloadCsv, formatDate, useBatches } from "@/lib/admin-store";
import { brand, OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId, nfcUrl, normalizeCode, qrUrl } from "@/lib/codes";
import { getProfile } from "@/lib/profiles";
import type { CodeStatus } from "@/lib/types";
import { PageHead } from "./admin-shell";
import { CodeActions } from "./code-row-actions";
import { StatusBadge } from "./status-badge";

export function BatchDetail({ id }: { id: string }) {
  const { batches, overrides } = useBatches();
  const batch = batches.find((b) => b.id === id);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [q, setQ] = useState("");
  const [printing, setPrinting] = useState(false);

  const codes = useMemo(() => (batch ? codesFor([batch], overrides) : []), [batch, overrides]);
  const needle = normalizeCode(q.replace(/^AR-?/i, ""));
  const shown = codes.filter((c) => c.id.includes(needle));

  if (!batch) {
    return (
      <div className="rounded-3xl bg-paper p-10 text-center">
        <p className="text-lg font-bold">Batch not found</p>
        <Link href={`${OWNER_BASE}/batches`} className="mt-4 inline-block text-sm font-semibold underline">
          Back to batches
        </Link>
      </div>
    );
  }

  const count = (s: CodeStatus) => codes.filter((c) => c.status === s).length;

  /** List for the print shop. Cards carry nothing secret: setup codes are emailed after approval. */
  const exportCsv = () =>
    downloadCsv(`${batch.id}-codes.csv`, [["Printed ID", "QR link", "NFC link", "Status"], ...codes.map((c) => [formatId(c.id), qrUrl(c.id), nfcUrl(c.id), c.status])]);

  const printCards = () => {
    setPrinting(true);
    window.addEventListener("afterprint", () => setPrinting(false), { once: true });
    window.setTimeout(() => window.print(), 80);
  };

  return (
    <>
      <Link href={`${OWNER_BASE}/batches`} className="no-print mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink">
        <ArrowLeft className="size-4" /> Batches
      </Link>
      <PageHead title={batch.name} line={`${batch.id} · ${formatDate(batch.createdAt)} · ${batch.count} codes`}>
        <Button variant="secondary" onClick={exportCsv}>
          <Download className="size-4" /> Export list
        </Button>
        <Button onClick={printCards}>
          <Printer className="size-4" /> Print cards
        </Button>
      </PageHead>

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
        <Lock className="size-4 shrink-0" /> Cards carry only the QR and its ID. A buyer gets a setup code by email after you approve their request.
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
            {shown.map((c) => (
              <div key={c.id} className="flex flex-col rounded-3xl bg-paper p-4">
                <Qr value={qrUrl(c.id)} className="w-full" />
                <p className="mt-3 truncate font-mono text-[11px] font-bold">{formatId(c.id)}</p>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <StatusBadge status={c.status} className="px-2 text-[0.625rem]" />
                  <CodeActions id={c.id} />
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
                {shown.map((c) => {
                  const biz = c.businessSlug ? getProfile(c.businessSlug) : undefined;
                  return (
                    <tr key={c.id} className="transition-colors hover:bg-mist/60">
                      <td className="px-5 py-3">
                        <Qr value={qrUrl(c.id)} className="size-10" />
                      </td>
                      <td className="px-3 py-3 font-mono font-semibold">{formatId(c.id)}</td>
                      <td className="px-3 py-3">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="px-3 py-3 font-medium">
                        {biz ? (
                          <Link href={`/p/${biz.slug}`} className="hover:underline">
                            {biz.name}
                          </Link>
                        ) : (
                          <span className="text-slate">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <CodeActions id={c.id} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {shown.length === 0 && <p className="py-10 text-center text-sm font-semibold text-slate">No codes match.</p>}
      </div>

      {/* Printable cards: QR + ID + domain. Nothing secret is printed. */}
      <div className="hidden print:block">
        <p className="mb-4 text-sm font-bold">
          {batch.name} · {batch.id}
        </p>
        <div className="grid grid-cols-4 gap-4">
          {printing &&
            codes.map((c) => (
              <div key={c.id} className="break-inside-avoid rounded-xl border border-line p-3 text-center">
                <Qr value={qrUrl(c.id)} className="w-full" margin={2} />
                <p className="mt-2 font-mono text-[0.625rem] font-bold">{formatId(c.id)}</p>
                <p className="text-[0.5625rem]">{brand.domain}</p>
              </div>
            ))}
        </div>
      </div>

    </>
  );
}
