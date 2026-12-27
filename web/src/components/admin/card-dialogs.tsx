"use client";
import { LoaderCircle, X } from "lucide-react";
import { m } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatId } from "@/lib/codes";
import { deactivateCard, reactivateUser, releaseCard, replaceCard, switchCardOff, switchCardOn, type OwnerCodeRow } from "@/lib/owner-api";
import { StockPicker } from "./stock-picker";
import { isStepUpCancelled, useStepUp } from "./step-up";

/** A dialog that slides up from the bottom on a phone and sits in the middle on a wider screen. */
export function Sheet({ title, children, onClose, labelId }: { title: string; labelId: string; children: React.ReactNode; onClose: () => void }) {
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
        className="max-h-dvh w-full min-w-0 overflow-y-auto rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={labelId} className="min-w-0 text-2xl font-extrabold tracking-tight break-words">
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

/** An on/off switch with its label. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-2xl bg-mist px-4 py-3 text-left text-sm font-semibold"
    >
      <span className="min-w-0">{label}</span>
      <span className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", checked ? "bg-ink" : "bg-cloud")}>
        <span className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-paper shadow transition-transform", checked && "translate-x-5")} />
      </span>
    </button>
  );
}

/** What Deactivate or Activate does to this card. */
function change(card: OwnerCodeRow) {
  const name = card.title || "this shop";
  if (card.status === "active") {
    // One card at a time: the shop's other cards keep working (suspend the whole account in Users).
    return {
      title: "Deactivate this card?",
      line: `It stops opening the page of ${name}. Their other cards keep working. If no card of theirs is left on, the page goes offline. Activate switches it on again.`,
      label: "Deactivate",
      run: () => switchCardOff(card.publicId),
    };
  }
  if (card.status === "suspended" && card.switchedOff) {
    return { title: "Activate this card?", line: `It opens the page of ${name} again.`, label: "Activate", run: () => switchCardOn(card.publicId) };
  }
  switch (card.status) {
    case "suspended":
      return { title: `Activate ${name}?`, line: "The page goes back online and they can sign in again.", label: "Activate", run: () => reactivateUser(card.account!.id) };
    case "held":
      return {
        title: "Activate this card?",
        line: "It goes back In stock, so it can be set up again, with its sign-up count reset.",
        label: "Activate",
        run: () => releaseCard(card.publicId),
      };
    default:
      return {
        title: "Deactivate this card?",
        line: "It goes On hold: nobody can set it up until you activate it.",
        label: "Deactivate",
        run: () => deactivateCard(card.publicId),
      };
  }
}

export function ToggleDialog({ card, onClose, onDone }: { card: OwnerCodeRow; onClose: () => void; onDone: () => void }) {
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
 * Replace a damaged or lost card (step-up): a card from stock opens the same page from now on and
 * becomes the shop's main card. The old card is switched off (it can be switched on again), unless
 * "Keep the old card working" is on, and then both cards open the page.
 */
export function ReplaceDialog({ code, onClose, onDone }: { code: OwnerCodeRow; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const withStepUp = useStepUp();
  const [picked, setPicked] = useState<OwnerCodeRow | null>(null);
  const [reason, setReason] = useState("");
  const [keepOld, setKeepOld] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = code.title || "the same page";
  const valid = picked !== null && reason.trim().length >= 5;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!picked || !valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await withStepUp(() => replaceCard(code.publicId, picked.publicId, reason.trim(), keepOld));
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
          Pick a card from stock for <span className="font-semibold text-ink">{name}</span>. It opens their page from now on, in place of{" "}
          <span className="font-mono font-semibold text-ink">{formatId(code.publicId)}</span>.
        </p>
        <div className="mt-6 space-y-4">
          <StockPicker value={picked} onChange={setPicked} label="New card" />
          <Field label="Reason" htmlFor={`${id}-why`} hint="For the audit log">
            <Input id={`${id}-why`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Card damaged by water" />
          </Field>
          <div>
            <Switch checked={keepOld} onChange={setKeepOld} label="Keep the old card working" />
            <p className="mt-2 text-sm text-graphite">{keepOld ? `Both cards open ${name}.` : "The old card is switched off. You can switch it on again later."}</p>
          </div>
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
