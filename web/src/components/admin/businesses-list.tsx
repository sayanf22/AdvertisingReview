"use client";

import { ArrowUpRight, Check, Search, TriangleAlert, UserCog } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { inputClass } from "@/components/ui/field";
import { formatDate } from "@/lib/admin-store";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId } from "@/lib/codes";
import { listBusinesses, useDebounced, useLoad } from "@/lib/owner-api";
import { isDark } from "@/lib/style";
import { getPreset, pageKinds } from "@/lib/templates";
import { PageHead } from "./admin-shell";
import { StatusBadge } from "./status-badge";

/**
 * Live pages: every published shop page, read from the published version only
 * (GET /api/owner/businesses), to check that pages work and get visitors: 30-day traffic, last publish,
 * the shop's cards and plain page problems. Details opens the shop (account, cards, traffic, history).
 */
export function BusinessesList() {
  const [q, setQ] = useState("");
  const needle = useDebounced(q.trim());
  const { data, error, loading } = useLoad(`businesses:${needle}`, () => listBusinesses(needle || undefined));
  const list = data?.businesses ?? [];

  return (
    <>
      <PageHead title="Live pages" line="A shop's page appears here once they publish it. Use this list to check pages work and get visitors." />

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email, phone, name or category" aria-label="Search live pages" className={cn(inputClass, "pl-11 md:max-w-md")} />
      </div>

      {error && (
        <p className="mt-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {error}
        </p>
      )}

      <div className="mt-4 grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
        {list.map((p, i) => {
          const tpl = getPreset(p.preset ?? undefined);
          const kind = pageKinds.find((k) => k.id === p.kind)?.name;
          return (
            <m.article key={p.profileId} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} className="flex flex-col rounded-3xl bg-paper p-5 md:p-6">
              <div className="flex items-start gap-4">
                <span className={cn("grid size-14 shrink-0 place-items-center rounded-full text-base font-bold", p.background && isDark(p.background) ? "bg-ink text-paper" : "border border-line bg-mist")}>
                  {p.initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-bold break-words">{p.name}</p>
                  {p.category && <p className="text-sm text-slate">{p.category}</p>}
                </div>
              </div>

              <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-line pt-4 text-sm">
                <div className="col-span-2">
                  <dt className="text-xs font-semibold text-slate">Owner</dt>
                  <dd className="mt-0.5 font-semibold break-words">
                    {p.owner.name} <span className="font-normal text-slate">· {p.owner.email}</span>
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-xs font-semibold text-slate">Page type</dt>
                  <dd className="mt-0.5 font-semibold">{kind ? (tpl ? `${kind} · ${tpl.name}` : kind) : "—"}</dd>
                </div>
                <div title="Visitors are counted once per day">
                  <dt className="text-xs font-semibold text-slate">Traffic · 30 days</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">
                    {p.traffic30.views} {p.traffic30.views === 1 ? "view" : "views"} · {p.traffic30.visitors} {p.traffic30.visitors === 1 ? "visitor" : "visitors"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-slate">Last published</dt>
                  <dd className="mt-0.5 font-semibold">{p.publishedAt ? formatDate(p.publishedAt) : "—"}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-xs font-semibold text-slate">{p.cards.length === 1 ? "Card" : "Cards"}</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-3 gap-y-1.5">
                    {p.cards.map((c) => (
                      <span key={c.publicId} className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[13px] font-semibold break-all">{formatId(c.publicId)}</span>
                        <StatusBadge status={c.status} switchedOff={c.switchedOff} />
                      </span>
                    ))}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="sr-only">Page check</dt>
                  <dd className="flex flex-wrap gap-1.5">
                    {p.health.length === 0 ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-2.5 py-1 text-xs font-semibold">
                        <Check className="size-3.5" strokeWidth={3} /> Looks good
                      </span>
                    ) : (
                      p.health.map((issue) => (
                        <span key={issue} className="inline-flex items-center gap-1.5 rounded-full border border-ink px-2.5 py-1 text-xs font-semibold">
                          <TriangleAlert className="size-3.5" /> {issue}
                        </span>
                      ))
                    )}
                  </dd>
                </div>
              </dl>

              <div className="mt-auto grid grid-cols-2 gap-2 pt-5">
                <Link
                  href={`/p/${p.slug}`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-ink px-4 text-sm font-semibold text-paper hover:bg-graphite"
                >
                  Open page <ArrowUpRight className="size-4" />
                </Link>
                <Link
                  href={`${OWNER_BASE}/users/${p.userId}`}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold hover:border-ink"
                >
                  <UserCog className="size-4" /> Details
                </Link>
              </div>
            </m.article>
          );
        })}
      </div>
      {!loading && list.length === 0 && <p className="py-12 text-center text-sm font-semibold text-slate">{needle ? "No live pages match." : "No pages are online yet."}</p>}
    </>
  );
}
