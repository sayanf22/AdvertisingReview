"use client";

import { LoaderCircle, Replace, Search, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useId, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input, inputClass } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { useCodes } from "@/lib/admin-store";
import { errorText } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId, qrUrl, statusLabel } from "@/lib/codes";
import { releaseCard, replaceCard, useDebounced, type OwnerCodeRow } from "@/lib/owner-api";
import type { CodeStatus } from "@/lib/types";
import { PageHead } from "./admin-shell";
import { CodeActions } from "./code-row-actions";
import { StatusBadge } from "./status-badge";
import { isStepUpCancelled, useStepUp } from "./step-up";

const filters: (CodeStatus | "all")[] = ["all", "generated", "in_stock", "sold", "claim_pending", "approved", "active", "held", "suspended", "retired"];
const PAGE = 20;

/** Every QR across all batches, filtered and paged on the server (GET /api/owner/codes). No card codes. */
export function CodesTable() {
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const [status, setStatus] = useState<CodeStatus | "all">("all");
  const list = useCodes({ status: status === "all" ? undefined : status, q: needle }, PAGE);
  const [replacing, setReplacing] = useState<OwnerCodeRow | null>(null);
  const [error, setError] = useState("");

  const count = (s: CodeStatus | "all") => list.counts?.[s] ?? 0;

  const release = async (code: OwnerCodeRow) => {
    setError("");
    try {
      await releaseCard(code.publicId);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <PageHead title="Codes" line="Every QR across all batches. Card codes are never shown." />

      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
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
              onClick={() => setStatus(f)}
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

      {(error || list.error) && (
        <p className="mt-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {error || list.error}
        </p>
      )}

      <div className="mt-4 overflow-hidden rounded-3xl bg-paper">
        <ul className="divide-y divide-line md:hidden">
          {list.codes.map((c) => (
            <li key={c.publicId} className="flex flex-wrap items-center gap-3 p-4">
              <Qr value={qrUrl(c.publicId)} className="size-12 shrink-0" />
              <div className="min-w-[8.5rem] flex-1">
                <p className="truncate font-mono text-[13px] font-bold">{formatId(c.publicId)}</p>
                <p className="text-xs text-slate">{c.batch.code}</p>
                <StatusBadge status={c.status} className="mt-1.5" />
              </div>
              {/* Wraps under the ID on narrow screens or with large text. */}
              <div className="ml-auto shrink-0">
                <RowActions code={c} onRelease={release} onReplace={setReplacing} />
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
            {list.codes.map((c) => (
              <tr key={c.publicId} className="transition-colors hover:bg-mist/60">
                <td className="px-5 py-3">
                  <Qr value={qrUrl(c.publicId)} className="size-10" />
                </td>
                <td className="px-3 py-3 font-mono font-semibold">{formatId(c.publicId)}</td>
                <td className="px-3 py-3">
                  <Link href={`${OWNER_BASE}/batches/${c.batch.id}`} className="font-medium hover:underline">
                    {c.batch.code}
                  </Link>
                </td>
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
                  <RowActions code={c} onRelease={release} onReplace={setReplacing} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!list.loading && list.codes.length === 0 && <p className="py-12 text-center text-sm font-semibold text-slate">No codes match.</p>}
      </div>

      {list.codes.length < list.total && (
        <div className="mt-5 flex justify-center">
          <Button variant="secondary" onClick={() => void list.more()} disabled={list.busy}>
            Show more · {list.total - list.codes.length} left
          </Button>
        </div>
      )}

      <AnimatePresence>
        {replacing && (
          <ReplaceDialog
            code={replacing}
            onClose={() => setReplacing(null)}
            onDone={() => {
              setReplacing(null);
              list.reload();
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function RowActions({ code, onRelease, onReplace }: { code: OwnerCodeRow; onRelease: (c: OwnerCodeRow) => void; onReplace: (c: OwnerCodeRow) => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      {code.status === "in_stock" && (
        // Selling goes through the Sell screen (scan check, audit log).
        <ButtonLink size="sm" variant="secondary" href={`${OWNER_BASE}/sell?id=${code.publicId}`}>
          Sell
        </ButtonLink>
      )}
      {code.status === "held" && (
        <Button size="sm" variant="secondary" title="Checked and safe: put back on sale with fresh attempt limits" onClick={() => onRelease(code)}>
          Release
        </Button>
      )}
      {code.status === "active" && (
        <Button size="sm" variant="secondary" title="Damaged or lost card: move this account to a new card" onClick={() => onReplace(code)}>
          <Replace className="size-4" /> Replace
        </Button>
      )}
      <CodeActions id={code.publicId} />
    </span>
  );
}

/**
 * Replace a damaged card (step-up): the old card is retired for good (it never opens a page again)
 * and an in-stock card is bound to the same account, which keeps its page and numbers.
 */
function ReplaceDialog({ code, onClose, onDone }: { code: OwnerCodeRow; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const withStepUp = useStepUp();
  const [newId, setNewId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = newId.trim().length > 0 && reason.trim().length >= 5;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await withStepUp(() => replaceCard(code.publicId, newId.trim(), reason.trim()));
      onDone();
    } catch (err) {
      if (!isStepUpCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] grid place-items-end bg-ink/50 backdrop-blur-sm sm:place-items-center sm:p-4" onClick={onClose}>
      <m.form
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 30, opacity: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="w-full rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between">
          <h2 id={`${id}-title`} className="text-2xl font-extrabold tracking-tight">
            Replace card
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
            <X className="size-5" />
          </button>
        </div>
        <p className="mt-3 text-sm text-graphite">
          <span className="font-mono font-semibold text-ink">{formatId(code.publicId)}</span> is retired for good and stops opening the page. The new card opens{" "}
          {code.account?.businessName || "the same page"} from now on.
        </p>
        <div className="mt-6 space-y-4">
          <Field label="New card ID (in stock)" htmlFor={`${id}-new`}>
            <Input id={`${id}-new`} value={newId} onChange={(e) => setNewId(e.target.value)} maxLength={80} autoComplete="off" spellCheck={false} placeholder="AR-XXXX-XXXX-XXXX" className="font-mono uppercase" autoFocus />
          </Field>
          <Field label="Reason" htmlFor={`${id}-why`} hint="For the audit log">
            <Input id={`${id}-why`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Card damaged by water" />
          </Field>
        </div>
        <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
          {error}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid || busy}>
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : "Replace card"}
          </Button>
        </div>
      </m.form>
    </m.div>
  );
}
