"use client";

import { ArrowRight, Boxes, Building2, Clock, MailWarning, QrCode } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { createBatch, getOverview, useLoad } from "@/lib/owner-api";
import { OWNER_BASE } from "@/lib/brand";
import { formatDate } from "@/lib/admin-store";
import { PageHead } from "./admin-shell";
import { GuideBanner } from "./guide-banner";
import { GenerateBatchButton } from "./generate-batch";

/** Counts and the newest batches and sign-ups, from GET /api/owner/overview. */
export function Overview() {
  const { data, error, reload } = useLoad("overview", getOverview);
  const by = data?.cards.byStatus;
  const total = data?.cards.total ?? 0;
  const active = by?.active ?? 0;
  // The server counts legacy `sold` cards as in stock.
  const awaiting = by?.in_stock ?? 0;
  const waiting = (by?.claim_pending ?? 0) + (by?.approved ?? 0);
  const disabled = total - active - awaiting;
  const pending = data?.pending ?? [];
  const batches = data?.recentBatches ?? [];

  const add = async (name: string, count: number) => {
    const batch = await createBatch(name, count);
    reload();
    return batch;
  };

  const stats = [
    { label: "QR codes", value: total, icon: QrCode },
    { label: "Active", value: active, icon: Building2 },
    { label: "In stock", value: awaiting, icon: Clock },
    { label: "Being set up", value: waiting, icon: Boxes },
  ];

  return (
    <>
      <PageHead title="Overview" line="Codes, batches and businesses at a glance.">
        <GenerateBatchButton onCreate={add} />
      </PageHead>
      <GuideBanner />

      {error && (
        <p className="mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {error}
        </p>
      )}

      {data?.emailPause && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl bg-paper px-4 py-3" role="alert">
          <MailWarning className="mt-0.5 size-5 shrink-0" />
          <div className="text-sm">
            <p className="font-bold">Emails are paused: the Resend {data.emailPause.scope} sending limit is reached.</p>
            <p className="mt-1 text-slate">
              {data.emailPause.waiting} {data.emailPause.waiting === 1 ? "email is" : "emails are"} waiting (approval codes, reset links, alerts) and will
              go out from {new Date(data.emailPause.until).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} (India
              time). Nothing is dropped. Upgrade the Resend plan to send sooner.
            </p>
          </div>
        </div>
      )}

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
            <p className="mt-6 text-4xl font-extrabold tracking-tight tabular-nums md:text-5xl">{data ? s.value : "–"}</p>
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
            animate={{ width: `${total ? (active / total) * 100 : 0}%` }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            className="bg-ink"
          />
          <m.span
            initial={{ width: 0 }}
            animate={{ width: `${total ? (awaiting / total) * 100 : 0}%` }}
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
            {batches.map((b) => {
              const act = b.counts.active ?? 0;
              return (
                <li key={b.id}>
                  <Link href={`${OWNER_BASE}/batches/${b.id}`} className="group flex items-center gap-4 py-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mist">
                      <Boxes className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{b.name}</span>
                      <span className="block text-xs text-slate">
                        {b.code} · {formatDate(b.createdAt)}
                      </span>
                    </span>
                    <span className="hidden w-32 sm:block">
                      <span className="block h-1.5 overflow-hidden rounded-full bg-cloud">
                        <span className="block h-full bg-ink" style={{ width: `${b.size ? (act / b.size) * 100 : 0}%` }} />
                      </span>
                      <span className="mt-1 block text-right text-xs font-medium text-slate tabular-nums">
                        {act}/{b.size} active
                      </span>
                    </span>
                    <ArrowRight className="size-4 text-slate transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
                  </Link>
                </li>
              );
            })}
            {data && batches.length === 0 && <li className="py-8 text-center text-sm font-semibold text-slate">No batches yet.</li>}
          </ul>
        </section>

        <section className="rounded-3xl bg-paper p-5 md:p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">
              Waiting for approval
              {(data?.pendingSignups ?? 0) > 0 && (
                <span className="ml-2 rounded-full bg-ink px-2 py-0.5 text-xs text-paper tabular-nums">{data?.pendingSignups}</span>
              )}
            </h2>
            <Link href={`${OWNER_BASE}/users`} className="inline-flex items-center gap-1 text-sm font-semibold hover:underline">
              Users <ArrowRight className="size-3.5" />
            </Link>
          </div>
          <ul className="mt-4 space-y-2">
            {pending.map((a) => {
              const business = a.businessName || a.name;
              return (
                <li key={a.id} className="flex items-center gap-3 rounded-2xl p-2">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mist text-xs font-bold">
                    {business.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{business}</span>
                    <span className="block truncate text-xs text-slate">{a.email}</span>
                  </span>
                  <Link href={`${OWNER_BASE}/users`} className="rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-paper hover:bg-graphite">
                    Review
                  </Link>
                </li>
              );
            })}
            {data && pending.length === 0 && <li className="py-8 text-center text-sm font-semibold text-slate">All caught up.</li>}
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
