"use client";

import { ArrowUpRight } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { OWNER_BASE } from "@/lib/brand";
import { Qr } from "@/components/ui/qr";
import { formatDate, useBatches } from "@/lib/admin-store";
import { qrUrl } from "@/lib/codes";
import { PageHead } from "./admin-shell";
import { GenerateBatchButton } from "./generate-batch";

export function BatchesList() {
  const { batches, add, loading, error } = useBatches();

  return (
    <>
      <PageHead title="Batches" line="Generate QR codes in bulk and hand them over.">
        <GenerateBatchButton onCreate={add} />
      </PageHead>

      {error && (
        <p className="mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {error}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
        {batches.map((b, i) => {
          const active = b.counts.active ?? 0;
          const awaiting = b.counts.in_stock ?? 0;
          return (
            <m.div key={b.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
              <Link
                href={`${OWNER_BASE}/batches/${b.id}`}
                className="group block rounded-3xl border border-transparent bg-paper p-5 transition-colors hover:border-ink md:p-6"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex -space-x-3">
                    {b.preview.slice(0, 3).map((pid) => (
                      <span key={pid} className="size-12 rounded-xl border-2 border-paper bg-paper p-1 shadow-sm ring-1 ring-line">
                        <Qr value={qrUrl(pid)} className="w-full" />
                      </span>
                    ))}
                  </div>
                  <span className="grid size-10 place-items-center rounded-full border border-line transition-colors group-hover:border-ink group-hover:bg-ink group-hover:text-paper">
                    <ArrowUpRight className="size-4" />
                  </span>
                </div>
                <p className="mt-6 text-lg font-bold">{b.name}</p>
                <p className="text-sm text-slate">
                  {b.code} · {formatDate(b.createdAt)}
                  {b.status === "generating" && " · Generating…"}
                  {b.status === "failed" && " · Failed"}
                </p>
                <div className="mt-5 flex h-2 overflow-hidden rounded-full bg-cloud">
                  <span className="bg-ink" style={{ width: `${b.size ? (active / b.size) * 100 : 0}%` }} />
                  <span className="bg-steel" style={{ width: `${b.size ? (awaiting / b.size) * 100 : 0}%` }} />
                </div>
                <div className="mt-3 flex justify-between text-xs font-semibold text-graphite tabular-nums">
                  <span>{b.size} codes</span>
                  <span>
                    {active} active · {awaiting} in stock
                  </span>
                </div>
              </Link>
            </m.div>
          );
        })}
      </div>
      {!loading && batches.length === 0 && <p className="rounded-3xl bg-paper py-14 text-center text-sm font-semibold text-slate">No batches yet.</p>}
    </>
  );
}
