"use client";

import { ArrowRight, Boxes, Building2, Clock, QrCode } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { useAccounts } from "@/lib/accounts";
import { OWNER_BASE } from "@/lib/brand";
import { codesFor, formatDate, setCodeState, useBatches } from "@/lib/admin-store";
import { PageHead } from "./admin-shell";
import { GenerateBatchButton } from "./generate-batch";

export function Overview() {
  const { batches, add, overrides } = useBatches();
  const { accounts, setStatus } = useAccounts();
  const pending = accounts.filter((a) => a.status === "pending");
  const codes = codesFor(batches, overrides);
  const active = codes.filter((c) => c.status === "active").length;
  const awaiting = codes.filter((c) => c.status === "in_stock").length;
  const sold = codes.filter((c) => c.status === "sold" || c.status === "claim_pending").length;
  const disabled = codes.length - active - awaiting;

  const stats = [
    { label: "QR codes", value: codes.length, icon: QrCode },
    { label: "Active", value: active, icon: Building2 },
    { label: "In stock", value: awaiting, icon: Clock },
    { label: "Sold, not set up", value: sold, icon: Boxes },
  ];

  return (
    <>
      <PageHead title="Overview" line="Codes, batches and businesses at a glance.">
        <GenerateBatchButton onCreate={add} />
      </PageHead>

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        {stats.map((s, i) => (
          <m.div
            key={s.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className={i === 0 ? "rounded-3xl bg-ink p-5 text-paper md:p-6" : "rounded-3xl bg-paper p-5 md:p-6"}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold opacity-80">{s.label}</span>
              <s.icon className="size-4 opacity-70" />
            </div>
            <p className="mt-6 text-4xl font-extrabold tracking-tight tabular-nums md:text-5xl">{s.value}</p>
          </m.div>
        ))}
      </div>

      <div className="mt-4 rounded-3xl bg-paper p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-bold">Code status</p>
          <div className="flex flex-wrap gap-4 text-xs font-semibold text-graphite">
            <Legend cls="bg-ink" label={`Active ${active}`} />
            <Legend cls="bg-steel" label={`In stock ${awaiting}`} />
            <Legend cls="bg-cloud" label={`Other ${disabled}`} />
          </div>
        </div>
        <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-cloud">
          <m.span
            initial={{ width: 0 }}
            animate={{ width: `${(active / codes.length) * 100}%` }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            className="bg-ink"
          />
          <m.span
            initial={{ width: 0 }}
            animate={{ width: `${(awaiting / codes.length) * 100}%` }}
            transition={{ duration: 0.9, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
            className="bg-steel"
          />
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <section className="rounded-3xl bg-paper p-5 md:p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Recent batches</h2>
            <Link href={`${OWNER_BASE}/batches`} className="inline-flex items-center gap-1 text-sm font-semibold hover:underline">
              All <ArrowRight className="size-3.5" />
            </Link>
          </div>
          <ul className="mt-4 divide-y divide-line">
            {batches.slice(0, 4).map((b) => {
              const bc = codes.filter((c) => c.batchId === b.id);
              const act = bc.filter((c) => c.status === "active").length;
              return (
                <li key={b.id}>
                  <Link href={`${OWNER_BASE}/batches/${b.id}`} className="group flex items-center gap-4 py-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mist">
                      <Boxes className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{b.name}</span>
                      <span className="block text-xs text-slate">
                        {b.id} · {formatDate(b.createdAt)}
                      </span>
                    </span>
                    <span className="hidden w-32 sm:block">
                      <span className="block h-1.5 overflow-hidden rounded-full bg-cloud">
                        <span className="block h-full bg-ink" style={{ width: `${(act / b.count) * 100}%` }} />
                      </span>
                      <span className="mt-1 block text-right text-xs font-medium text-slate tabular-nums">
                        {act}/{b.count} active
                      </span>
                    </span>
                    <ArrowRight className="size-4 text-slate transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="rounded-3xl bg-paper p-5 md:p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">
              Waiting for approval
              {pending.length > 0 && (
                <span className="ml-2 rounded-full bg-ink px-2 py-0.5 text-xs text-paper tabular-nums">{pending.length}</span>
              )}
            </h2>
            <Link href={`${OWNER_BASE}/users`} className="inline-flex items-center gap-1 text-sm font-semibold hover:underline">
              Users <ArrowRight className="size-3.5" />
            </Link>
          </div>
          <ul className="mt-4 space-y-2">
            {pending.slice(0, 4).map((a) => (
              <li key={a.email} className="flex items-center gap-3 rounded-2xl p-2">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mist text-xs font-bold">
                  {a.businessName.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{a.businessName}</span>
                  <span className="block truncate text-xs text-slate">{a.email}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStatus(a.email, "approved");
                    if (a.qrId) setCodeState(a.qrId, "active", { accountEmail: a.email }, "claim_pending");
                  }}
                  className="rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-paper hover:bg-graphite"
                >
                  Approve
                </button>
              </li>
            ))}
            {pending.length === 0 && <li className="py-8 text-center text-sm font-semibold text-slate">All caught up.</li>}
          </ul>
        </section>
      </div>
    </>
  );
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`size-2.5 rounded-full ${cls}`} />
      {label}
    </span>
  );
}
