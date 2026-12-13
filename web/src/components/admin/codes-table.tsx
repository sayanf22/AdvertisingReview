"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { codesFor, setCodeState, useBatches } from "@/lib/admin-store";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId, normalizeCode, qrUrl, statusLabel } from "@/lib/codes";
import { getProfile } from "@/lib/profiles";
import type { CodeStatus, QrCode } from "@/lib/types";
import { PageHead } from "./admin-shell";
import { CodeActions } from "./code-row-actions";
import { StatusBadge } from "./status-badge";

const filters: (CodeStatus | "all")[] = ["all", "in_stock", "sold", "claim_pending", "approved", "active", "held", "retired"];
const PAGE = 20;

export function CodesTable() {
  const { batches, overrides } = useBatches();
  const codes = useMemo(() => codesFor(batches, overrides), [batches, overrides]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<CodeStatus | "all">("all");
  const [limit, setLimit] = useState(PAGE);

  const needle = q.trim().toLowerCase();
  const idNeedle = normalizeCode(q.replace(/^AR-?/i, ""));
  const filtered = codes.filter((c) => {
    if (status !== "all" && c.status !== status) return false;
    if (!needle) return true;
    const biz = c.businessSlug ? getProfile(c.businessSlug)?.name.toLowerCase() : "";
    return (idNeedle && c.id.includes(idNeedle)) || c.batchId.toLowerCase().includes(needle) || !!biz?.includes(needle);
  });

  const count = (s: CodeStatus | "all") => (s === "all" ? codes.length : codes.filter((c) => c.status === s).length);

  return (
    <>
      <PageHead title="Codes" line="Every QR across all batches. Setup codes are never shown." />

      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setLimit(PAGE);
            }}
            placeholder="Search ID, batch or business"
            aria-label="Search codes"
            className={cn(inputClass, "pl-11 md:max-w-md")}
          />
        </div>
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          {filters.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => {
                setStatus(f);
                setLimit(PAGE);
              }}
              aria-pressed={status === f}
              className={cn(
                "inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                status === f ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink",
              )}
            >
              {f === "all" ? "All" : statusLabel[f]}
              <span className={cn("text-xs tabular-nums", status === f ? "text-white/70" : "text-slate")}>{count(f)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 overflow-hidden rounded-3xl bg-paper">
        <ul className="divide-y divide-line md:hidden">
          {filtered.slice(0, limit).map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 p-4">
              <Qr value={qrUrl(c.id)} className="size-12 shrink-0" />
              <div className="min-w-[8.5rem] flex-1">
                <p className="truncate font-mono text-[13px] font-bold">{formatId(c.id)}</p>
                <p className="text-xs text-slate">{c.batchId}</p>
                <StatusBadge status={c.status} className="mt-1.5" />
              </div>
              {/* Wraps under the ID on narrow screens or with large text. */}
              <div className="ml-auto shrink-0">
                <RowActions code={c} />
              </div>
            </li>
          ))}
        </ul>

        <table className="hidden w-full text-left text-sm md:table">
          <thead>
            <tr className="border-b border-line text-xs font-semibold text-slate">
              <th className="px-5 py-4">QR</th>
              <th className="px-3 py-4">Printed ID</th>
              <th className="px-3 py-4">Batch</th>
              <th className="px-3 py-4">Status</th>
              <th className="px-3 py-4">Page</th>
              <th className="px-5 py-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {filtered.slice(0, limit).map((c) => {
              const biz = c.businessSlug ? getProfile(c.businessSlug) : undefined;
              return (
                <tr key={c.id} className="transition-colors hover:bg-mist/60">
                  <td className="px-5 py-3">
                    <Qr value={qrUrl(c.id)} className="size-10" />
                  </td>
                  <td className="px-3 py-3 font-mono font-semibold">{formatId(c.id)}</td>
                  <td className="px-3 py-3">
                    <Link href={`${OWNER_BASE}/batches/${c.batchId}`} className="font-medium hover:underline">
                      {c.batchId}
                    </Link>
                  </td>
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
                    <RowActions code={c} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {filtered.length === 0 && <p className="py-12 text-center text-sm font-semibold text-slate">No codes match.</p>}
      </div>

      {limit < filtered.length && (
        <div className="mt-5 flex justify-center">
          <Button variant="secondary" onClick={() => setLimit((l) => l + PAGE)}>
            Show more · {filtered.length - limit} left
          </Button>
        </div>
      )}
    </>
  );
}

function RowActions({ code }: { code: QrCode }) {
  return (
    <span className="inline-flex items-center gap-1">
      {code.status === "in_stock" && (
        // Selling always goes through the Sell screen, which requires the buyer's email.
        <ButtonLink size="sm" variant="secondary" href={`${OWNER_BASE}/sell?id=${code.id}`}>
          Sell
        </ButtonLink>
      )}
      {code.status === "held" && (
        <Button size="sm" variant="secondary" title="Checked and safe: put back on sale" onClick={() => setCodeState(code.id, "sold", {}, code.status)}>
          Release
        </Button>
      )}
      <CodeActions id={code.id} />
    </span>
  );
}
