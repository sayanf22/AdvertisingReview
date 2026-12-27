"use client";
import { CircleHelp, LayoutGrid, LoaderCircle, Power, Replace, Rows3, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { useCodes } from "@/lib/admin-store";
import { errorText } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId, qrUrl, statusLabel, statusMeaning } from "@/lib/codes";
import { deactivateCard, reactivateUser, releaseCard, replaceCard, suspendUser, type OwnerCodeRow } from "@/lib/owner-api";
import type { CodeStatus } from "@/lib/types";
import { CodeActions } from "./code-row-actions";
import { StatusBadge } from "./status-badge";
import { isStepUpCancelled, useStepUp } from "./step-up";

export type CardView = "grid" | "list";

/** "Not active" filter order: the cards that need the owner come first. */
const INACTIVE: CodeStatus[] = ["claim_pending", "approved", "held", "suspended", "sold", "in_stock", "generated", "retired"];
const PAGE = 24;

export function ViewToggle({ view, onChange }: { view: CardView; onChange: (v: CardView) => void }) {
  return (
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
          onClick={() => onChange(v)}
          aria-pressed={view === v}
          aria-label={`${v} view`}
          className={cn("grid size-10 place-items-center rounded-full transition-colors", view === v ? "bg-ink text-paper" : "text-graphite hover:text-ink")}
        >
          <Icon className="size-4" />
        </button>
      ))}
    </div>
  );
}

/**
 * The cards of one batch (or of every batch), active ones apart from the rest, each with what the owner
 * can do to it. `refresh` changes when the batch itself changes; `onChange` after a card action.
 */
export function CardBoard({ q, batch, view, refresh = "", onChange }: { q: string; batch?: string; view: CardView; refresh?: string; onChange?: () => void }) {
  const [filter, setFilter] = useState<CodeStatus | "all">("all");
  const active = useCodes({ group: "active", q, batch }, PAGE);
  const rest = useCodes({ group: "inactive", status: filter === "all" ? undefined : filter, q, batch }, PAGE);
  const [toggling, setToggling] = useState<OwnerCodeRow | null>(null);
  const [replacing, setReplacing] = useState<OwnerCodeRow | null>(null);
  const reloadActive = active.reload;
  const reloadRest = rest.reload;
  const seen = useRef(refresh);
  useEffect(() => {
    if (seen.current === refresh) return;
    seen.current = refresh;
    reloadActive();
    reloadRest();
  }, [refresh, reloadActive, reloadRest]);

  const counts = rest.counts ?? active.counts;
  const chips: (CodeStatus | "all")[] = ["all", ...INACTIVE.filter((s) => s === filter || (counts?.[s] ?? 0) > 0)];
  const changed = () => {
    setToggling(null);
    setReplacing(null);
    reloadActive();
    reloadRest();
    onChange?.();
  };
  const shared = { view, showBatch: !batch, onToggle: setToggling, onReplace: setReplacing };

  return (
    <>
      <StatusHelp />
      <Section title="Active cards" line="Set up and opening their page." list={active} empty={q ? "No active cards match." : "No active cards yet."} {...shared} />
      <Section title="Not active" line="Not set up yet, waiting for you, or switched off." list={rest} empty={q ? "No cards match." : "Nothing here."} {...shared}>
        {chips.length > 2 && (
          <div className="no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            {chips.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setFilter(s)}
                aria-pressed={filter === s}
                className={cn(
                  "inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                  filter === s ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink",
                )}
              >
                {s === "all" ? "All" : statusLabel[s]}
                {s !== "all" && <span className={cn("text-xs tabular-nums", filter === s ? "text-white/70" : "text-slate")}>{counts?.[s] ?? 0}</span>}
              </button>
            ))}
          </div>
        )}
      </Section>
      <AnimatePresence>
        {toggling && <ToggleDialog key="toggle" card={toggling} onClose={() => setToggling(null)} onDone={changed} />}
        {replacing && <ReplaceDialog key="replace" code={replacing} onClose={() => setReplacing(null)} onDone={changed} />}
      </AnimatePresence>
    </>
  );
}

type Handlers = { onToggle: (c: OwnerCodeRow) => void; onReplace: (c: OwnerCodeRow) => void };

function Section({
  title,
  line,
  list,
  empty,
  view,
  showBatch,
  children,
  ...handlers
}: { title: string; line: string; list: ReturnType<typeof useCodes>; empty: string; view: CardView; showBatch: boolean; children?: React.ReactNode } & Handlers) {
  return (
    <section className="mt-8" aria-label={title}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-xl font-extrabold tracking-tight">
          {title} <span className="text-slate tabular-nums">{list.loading ? "" : list.total}</span>
        </h2>
        <p className="text-sm text-slate">{line}</p>
      </div>
      {children}
      {list.error && (
        <p className="mb-3 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {list.error}
        </p>
      )}
      {list.codes.length === 0 ? (
        <p className="rounded-3xl bg-paper px-4 py-8 text-center text-sm font-semibold text-slate">{list.loading ? "Loading…" : empty}</p>
      ) : view === "grid" ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 md:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]">
          {list.codes.map((c) => (
            <li key={c.publicId} className="flex min-w-0 flex-col rounded-3xl bg-paper p-4">
              <Qr value={qrUrl(c.publicId)} className={cn("w-full", c.status !== "active" && "opacity-60")} />
              <CardName card={c} showBatch={showBatch} />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
                <StatusBadge status={c.status} />
                <CodeActions id={c.publicId} />
              </div>
              <div className="mt-auto flex flex-col gap-2 pt-3">
                <Actions card={c} className="w-full" {...handlers} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-3xl bg-paper">
          {list.codes.map((c) => (
            <li key={c.publicId} className="flex flex-wrap items-center gap-3 p-4">
              <Qr value={qrUrl(c.publicId)} className={cn("size-12 shrink-0", c.status !== "active" && "opacity-60")} />
              <div className="min-w-[10rem] flex-1">
                <CardName card={c} showBatch={showBatch} compact />
              </div>
              <StatusBadge status={c.status} />
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                <Actions card={c} {...handlers} />
                <CodeActions id={c.publicId} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.codes.length < list.total && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" onClick={() => void list.more()} disabled={list.busy}>
            Show more · {list.total - list.codes.length} left
          </Button>
        </div>
      )}
    </section>
  );
}

function CardName({ card, showBatch, compact }: { card: OwnerCodeRow; showBatch: boolean; compact?: boolean }) {
  return (
    <>
      <p className={cn("text-sm font-bold break-words", !compact && "mt-3 line-clamp-2", !card.title && "text-slate")}>{card.title || "Not set up yet"}</p>
      <p className="mt-0.5 font-mono text-[11px] font-semibold break-all text-graphite">{formatId(card.publicId)}</p>
      {showBatch && <p className="text-[11px] text-slate">{card.batch.code}</p>}
    </>
  );
}

function Actions({ card, className, onToggle, onReplace }: { card: OwnerCodeRow; className?: string } & Handlers) {
  const note = "text-xs font-medium text-slate";
  const deactivate = (
    <Button size="sm" variant="secondary" className={className} onClick={() => onToggle(card)}>
      <Power className="size-4" /> Deactivate
    </Button>
  );
  switch (card.status) {
    case "active":
      return (
        <>
          {deactivate}
          <Button size="sm" variant="ghost" className={className} title="Damaged or lost card: move this account to a new card" onClick={() => onReplace(card)}>
            <Replace className="size-4" /> Replace
          </Button>
        </>
      );
    case "in_stock":
      return (
        <>
          {/* Selling goes through the Sell screen (scan check, audit log). */}
          <ButtonLink size="sm" className={className} href={`${OWNER_BASE}/sell?id=${card.publicId}`}>
            Sell
          </ButtonLink>
          {deactivate}
        </>
      );
    case "sold":
      return deactivate;
    case "held":
    case "suspended":
      return (
        <Button size="sm" className={className} onClick={() => onToggle(card)}>
          <Power className="size-4" /> Activate
        </Button>
      );
    case "claim_pending":
    case "approved":
      return (
        <ButtonLink size="sm" className={className} href={`${OWNER_BASE}/users`} title="Approve, reject or hold this sign-up">
          Review
        </ButtonLink>
      );
    case "retired":
      return <p className={note}>Replaced for good</p>;
    default:
      // Not in stock yet: the whole batch goes in stock at once, from its page.
      return (
        <ButtonLink size="sm" variant="secondary" className={className} href={`${OWNER_BASE}/batches/${card.batch.id}`}>
          Open batch
        </ButtonLink>
      );
  }
}

/** What each status means, one line each, opened on demand. */
function StatusHelp() {
  const [open, setOpen] = useState(false);
  const order: CodeStatus[] = ["generated", "in_stock", "sold", "claim_pending", "approved", "active", "held", "suspended", "retired"];
  return (
    <div className="mt-6">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-1.5 text-sm font-bold underline underline-offset-4">
        <CircleHelp className="size-4" /> What do the statuses mean?
      </button>
      {open && (
        <dl className="mt-3 grid gap-3 rounded-3xl bg-paper p-4 md:grid-cols-2 md:p-5">
          {order.map((s) => (
            <div key={s} className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <dt className="w-36 shrink-0">
                <StatusBadge status={s} />
              </dt>
              <dd className="min-w-[12rem] flex-1 text-sm text-graphite">{statusMeaning[s]}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** What Deactivate or Activate does to this card. A card with an account suspends or reactivates it. */
function change(card: OwnerCodeRow) {
  const name = card.title || "this card";
  switch (card.status) {
    case "active":
      return {
        title: `Deactivate ${name}?`,
        line: "The card stops opening the page, the page goes offline and they are signed out. Activate brings it all back.",
        label: "Deactivate",
        run: () => suspendUser(card.account!.id),
      };
    case "suspended":
      return { title: `Activate ${name}?`, line: "The page goes back online and they can sign in again.", label: "Activate", run: () => reactivateUser(card.account!.id) };
    case "held":
      return {
        title: "Activate this card?",
        line: `It goes back to ${card.soldAt ? "Sold, ready for its buyer" : "In stock"}, with fresh attempt limits.`,
        label: "Activate",
        run: () => releaseCard(card.publicId),
      };
    default:
      return {
        title: "Deactivate this card?",
        line: "It goes On hold: it can't be sold or set up until you activate it.",
        label: "Deactivate",
        run: () => deactivateCard(card.publicId),
      };
  }
}

function Sheet({ title, children, onClose, labelId }: { title: string; labelId: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] grid place-items-end bg-ink/50 backdrop-blur-sm sm:place-items-center sm:p-4" onClick={onClose}>
      <m.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 30, opacity: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        className="max-h-dvh w-full overflow-y-auto rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={labelId} className="text-2xl font-extrabold tracking-tight break-words">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-mist">
            <X className="size-5" />
          </button>
        </div>
        {children}
      </m.div>
    </m.div>
  );
}

function ToggleDialog({ card, onClose, onDone }: { card: OwnerCodeRow; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const [action] = useState(() => change(card));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      await action.run();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Sheet title={action.title} labelId={`${id}-title`} onClose={onClose}>
      <p className="mt-3 font-mono text-sm font-semibold">{formatId(card.publicId)}</p>
      <p className="mt-2 text-sm text-graphite">{action.line}</p>
      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void confirm()} disabled={busy}>
          {busy ? <LoaderCircle className="size-4 animate-spin" /> : action.label}
        </Button>
      </div>
    </Sheet>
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
    <Sheet title="Replace card" labelId={`${id}-title`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="mt-3 text-sm text-graphite">
          <span className="font-mono font-semibold text-ink">{formatId(code.publicId)}</span> is retired for good and stops opening the page. The new card opens{" "}
          {code.title || "the same page"} from now on.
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
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid || busy}>
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : "Replace card"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
