"use client";

import { ArrowUpRight, Search } from "lucide-react";
import { m } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { inputClass } from "@/components/ui/field";
import { LinkIcon } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import { isDark } from "@/lib/style";
import { codeForBusiness } from "@/lib/codes";
import { profiles } from "@/lib/profiles";
import { getPreset, pageKinds } from "@/lib/templates";
import { PageHead } from "./admin-shell";
import { StatusBadge } from "./status-badge";

export function BusinessesList() {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = profiles.filter(
    (p) => !needle || p.name.toLowerCase().includes(needle) || p.category.toLowerCase().includes(needle),
  );

  return (
    <>
      <PageHead title="Businesses" line="Shopkeepers with a live profile." />

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name or category"
          aria-label="Search businesses"
          className={cn(inputClass, "pl-11 md:max-w-md")}
        />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
        {list.map((p, i) => {
          const code = codeForBusiness(p.slug);
          const tpl = getPreset(p.preset);
          return (
            <m.article
              key={p.slug}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="rounded-3xl bg-paper p-5 md:p-6"
            >
              <div className="flex items-start gap-4">
                <span
                  className={cn(
                    "grid size-14 shrink-0 place-items-center rounded-full text-base font-bold",
                    isDark(p.style.background) ? "bg-ink text-paper" : "border border-line bg-mist",
                  )}
                >
                  {p.initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-bold">{p.name}</p>
                  <p className="text-sm text-slate">{p.category}</p>
                </div>
                <Link
                  href={`/p/${p.slug}`}
                  aria-label={`Open ${p.name}`}
                  className="grid size-10 shrink-0 place-items-center rounded-full border border-line transition-colors hover:border-ink hover:bg-ink hover:text-paper"
                >
                  <ArrowUpRight className="size-4" />
                </Link>
              </div>

              <div className="mt-5 flex flex-wrap gap-1.5">
                {p.links.map((l) => (
                  <span key={l.id} className="grid size-8 place-items-center rounded-full bg-mist" title={l.label}>
                    <LinkIcon kind={l.kind} className="size-3.5" />
                  </span>
                ))}
              </div>

              <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm">
                <div>
                  <dt className="text-xs font-semibold text-slate">QR</dt>
                  <dd className="mt-0.5 font-mono font-semibold">{code?.id ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-slate">Template</dt>
                  <dd className="mt-0.5 font-semibold">{tpl ? `${pageKinds.find((k) => k.id === p.kind)?.name} · ${tpl.name}` : "—"}</dd>
                </div>
              </dl>
              {code && <StatusBadge status={code.status} className="mt-4" />}
            </m.article>
          );
        })}
      </div>
      {list.length === 0 && <p className="py-12 text-center text-sm font-semibold text-slate">No businesses match.</p>}
    </>
  );
}
