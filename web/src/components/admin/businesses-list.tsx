"use client";

import { ArrowUpRight, Search, UserCog } from "lucide-react";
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
 * Live pages: every page that is online, read from the published version only
 * (GET /api/owner/businesses). Look only. Accounts are managed in Users, cards in Codes.
 */
export function BusinessesList() {
  const [q, setQ] = useState("");
  const needle = useDebounced(q.trim());
  const { data, error, loading } = useLoad(`businesses:${needle}`, () => listBusinesses(needle || undefined));
  const list = data?.businesses ?? [];

  return (
    <>
      <PageHead title="Live pages" line="Every shop page that's online, to open and check. To approve or switch off an account, use Users." />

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
                <StatusBadge status={p.card.status} />
              </div>

              <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-line pt-4 text-sm">
                <div className="col-span-2">
                  <dt className="text-xs font-semibold text-slate">Owner</dt>
                  <dd className="mt-0.5 font-semibold break-words">
                    {p.owner.name} <span className="font-normal text-slate">· {p.owner.email}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-slate">Card</dt>
                  <dd className="mt-0.5 font-mono text-[13px] font-semibold break-all">{formatId(p.card.publicId)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-slate">Page type</dt>
                  <dd className="mt-0.5 font-semibold">{kind ? (tpl ? `${kind} · ${tpl.name}` : kind) : "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-slate">Buttons</dt>
                  <dd className="mt-0.5 font-semibold">{p.links.length}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-slate">Last published</dt>
                  <dd className="mt-0.5 font-semibold">{p.publishedAt ? formatDate(p.publishedAt) : "—"}</dd>
                </div>
              </dl>

              <div className="mt-5 grid grid-cols-2 gap-2">
                <Link
                  href={`/p/${p.slug}`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-ink px-4 text-sm font-semibold text-paper hover:bg-graphite"
                >
                  Open page <ArrowUpRight className="size-4" />
                </Link>
                <Link
                  href={`${OWNER_BASE}/users?tab=${p.accountStatus}&q=${encodeURIComponent(p.owner.email)}`}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-line px-4 text-sm font-semibold hover:border-ink"
                >
                  <UserCog className="size-4" /> Manage account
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
