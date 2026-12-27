"use client";
import { CircleHelp, LayoutGrid, Plus, Power, Replace, Rows3, Store } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Qr } from "@/components/ui/qr";
import { useCodes } from "@/lib/admin-store";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId, qrUrl, statusLabel, statusMeaning } from "@/lib/codes";
import type { OwnerCodeRow } from "@/lib/owner-api";
import { pageKinds } from "@/lib/templates";
import type { CodeStatus } from "@/lib/types";
import { ReplaceDialog, ToggleDialog } from "./card-dialogs";
import { CodeActions } from "./code-row-actions";
import { MoreCardsDialog } from "./more-cards";
import { StatusBadge } from "./status-badge";

export type CardView = "grid" | "list";
/** Where a card that isn't in stock yet sends the owner, instead of "Open batch" (the batch page points to its own steps). */
export type PendingHint = { label: string; href: string };

/** "Not active" filter order: the cards that need the owner come first. */
const INACTIVE: CodeStatus[] = ["claim_pending", "approved", "held", "suspended", "in_stock", "generated", "retired"];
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
export function CardBoard({
  q,
  batch,
  view,
  refresh = "",
  onChange,
  pendingHint,
}: {
  q: string;
  batch?: string;
  view: CardView;
  refresh?: string;
  onChange?: () => void;
  pendingHint?: PendingHint;
}) {
  const [filter, setFilter] = useState<CodeStatus | "all">("all");
  const active = useCodes({ group: "active", q, batch }, PAGE);
  const rest = useCodes({ group: "inactive", status: filter === "all" ? undefined : filter, q, batch }, PAGE);
  const [toggling, setToggling] = useState<OwnerCodeRow | null>(null);
  const [replacing, setReplacing] = useState<OwnerCodeRow | null>(null);
  const [more, setMore] = useState<OwnerCodeRow | null>(null);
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
  /** Reload the lists (a dialog may stay open to show its result). */
  const reload = () => {
    reloadActive();
    reloadRest();
    onChange?.();
  };
  const changed = () => {
    setToggling(null);
    setReplacing(null);
    reload();
  };
  const shared = { view, showBatch: !batch, pendingHint, onToggle: setToggling, onReplace: setReplacing, onMore: setMore };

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
        {/* Keyed by card and state: a dialog opened while the last one still fades out starts fresh. */}
        {toggling && <ToggleDialog key={`toggle-${toggling.publicId}-${toggling.status}`} card={toggling} onClose={() => setToggling(null)} onDone={changed} />}
        {replacing && <ReplaceDialog key={`replace-${replacing.publicId}`} code={replacing} onClose={() => setReplacing(null)} onDone={changed} />}
        {more && <MoreCardsDialog key={`more-${more.publicId}`} card={more} onClose={() => setMore(null)} onChanged={reload} />}
      </AnimatePresence>
    </>
  );
}

type Handlers = { pendingHint?: PendingHint; onToggle: (c: OwnerCodeRow) => void; onReplace: (c: OwnerCodeRow) => void; onMore: (c: OwnerCodeRow) => void };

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
                <StatusBadge status={c.status} switchedOff={c.switchedOff} />
                <CodeActions id={c.publicId} title={c.title} />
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
              <StatusBadge status={c.status} switchedOff={c.switchedOff} />
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                <Actions card={c} {...handlers} />
                <CodeActions id={c.publicId} title={c.title} />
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
  const kind = card.kind ? pageKinds.find((k) => k.id === card.kind)?.name : null;
  const person = card.owner && card.owner.name !== card.title ? card.owner.name : null;
  const details = card.status === "active" ? [person, kind ?? "No page type yet"].filter(Boolean).join(" · ") : null;
  return (
    <>
      <p className={cn("text-sm font-bold break-words", !compact && "mt-3 line-clamp-2", !card.title && "text-slate")}>{card.title || "Not set up yet"}</p>
      {card.email && <p className="mt-0.5 text-xs break-all text-graphite">{card.email}</p>}
      {details && <p className="mt-0.5 text-xs break-words text-graphite">{details}</p>}
      {card.stats && (
        <p className="mt-0.5 text-xs font-semibold break-words" title="Visitors are counted once per day">
          {card.stats.scans} {card.stats.scans === 1 ? "scan" : "scans"} · {card.stats.visitors} {card.stats.visitors === 1 ? "visitor" : "visitors"} · 30 days
        </p>
      )}
      <p className="mt-0.5 font-mono text-[11px] font-semibold break-all text-graphite">{formatId(card.publicId)}</p>
      {showBatch && <p className="text-[11px] text-slate">{card.batch.code}</p>}
    </>
  );
}

function Actions({ card, className, pendingHint, onToggle, onReplace, onMore }: { card: OwnerCodeRow; className?: string } & Handlers) {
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
          <Button size="sm" variant="ghost" className={className} title="Damaged or lost card: a card from stock opens this page instead" onClick={() => onReplace(card)}>
            <Replace className="size-4" /> Replace
          </Button>
          <Button size="sm" variant="ghost" className={className} title="Print this card again, or make more cards for this shop" onClick={() => onMore(card)}>
            <Plus className="size-4" /> More cards
          </Button>
          {card.account && (
            <ButtonLink size="sm" variant="ghost" className={className} href={`${OWNER_BASE}/users/${card.account.id}`} title="Account, cards, traffic and history of this shop">
              <Store className="size-4" /> Shop details
            </ButtonLink>
          )}
        </>
      );
    // Ready: whoever has the card scans it and sends a sign-up request (`sold` is legacy, the same).
    case "in_stock":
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
      return pendingHint ? (
        <a href={pendingHint.href} className={cn("inline-flex h-9 items-center justify-center rounded-full px-1 text-sm font-semibold underline underline-offset-4", className)}>
          {pendingHint.label}
        </a>
      ) : (
        <ButtonLink size="sm" variant="secondary" className={className} href={`${OWNER_BASE}/batches/${card.batch.id}`}>
          Open batch
        </ButtonLink>
      );
  }
}

/** What each status means, one line each, opened on demand. */
function StatusHelp() {
  const [open, setOpen] = useState(false);
  const order: CodeStatus[] = ["generated", "in_stock", "claim_pending", "approved", "active", "held", "suspended", "retired"];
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
          <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
            <dt className="w-36 shrink-0">
              <StatusBadge status="suspended" switchedOff />
            </dt>
            <dd className="min-w-[12rem] flex-1 text-sm text-graphite">You switched this card off. Switch it on to open the page again.</dd>
          </div>
        </dl>
      )}
    </div>
  );
}
