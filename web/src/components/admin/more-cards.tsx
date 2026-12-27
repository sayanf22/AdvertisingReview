"use client";
import { Copy, LoaderCircle, PackagePlus, Plus } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { errorText, saveBlob } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatId } from "@/lib/codes";
import { addStockCard, issueCards, listCodes, MAX_CARDS_PER_ACTION, reprintCard, useLoad, type OwnerCodeRow } from "@/lib/owner-api";
import { Sheet } from "./card-dialogs";
import { StockPicker } from "./stock-picker";
import { isStepUpCancelled, useStepUp } from "./step-up";

type Choice = "same" | "new" | "stock";

const CHOICES: { id: Choice; label: string; line: string; icon: typeof Copy }[] = [
  { id: "same", label: "Same card", line: "More copies of a card they have: the same QR, ID and NFC link.", icon: Copy },
  { id: "new", label: "New card", line: "New cards with their own QR and ID, already linked to this shop.", icon: Plus },
  { id: "stock", label: "From stock", line: "Link a printed card from stock to this shop.", icon: PackagePlus },
];

const amount = (text: string) => {
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= MAX_CARDS_PER_ACTION ? n : null;
};

/**
 * More cards for this shop (step-up for each): Same card prints more copies of one of its cards, New card
 * makes new cards bound to the shop, From stock links an in-stock card. Every card opens the shop's
 * page; switching a card off stops all its copies. Print files hold no secret and are built on request.
 */
export function MoreCardsDialog({ card, onClose, onChanged }: { card: OwnerCodeRow; onClose: () => void; onChanged: () => void }) {
  const id = useId();
  const withStepUp = useStepUp();
  const userId = card.account!.id;
  const business = card.title || "this shop";
  const [choice, setChoice] = useState<Choice>("same");
  const [source, setSource] = useState(card.publicId);
  const [copies, setCopies] = useState("1");
  const [count, setCount] = useState("1");
  const [stock, setStock] = useState<OwnerCodeRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  // The shop's working cards, for "Same card" when it has more than one.
  const { data } = useLoad(`shop-cards:${userId}:${result}`, () => listCodes({ group: "active", q: card.email ?? undefined, limit: 50 }));
  const shopCards = (data?.codes ?? []).filter((c) => c.account?.id === userId && !c.switchedOff);

  const n = choice === "same" ? amount(copies) : choice === "new" ? amount(count) : null;
  const ready = choice === "stock" ? stock !== null : n !== null;

  const run = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      if (choice === "same") {
        const file = await withStepUp(() => reprintCard(source, n!));
        saveBlob(file.blob, file.filename);
        setResult(`Print file for ${n} ${n === 1 ? "copy" : "copies"} downloaded.`);
      } else if (choice === "new") {
        const file = await withStepUp(() => issueCards(userId, n!));
        saveBlob(file.blob, file.filename);
        setResult(n === 1 ? `1 new card made. It opens ${business}.` : `${n} new cards made. They open ${business}.`);
        onChanged();
      } else if (stock) {
        await withStepUp(() => addStockCard(userId, stock.publicId));
        setResult(`${formatId(stock.publicId)} now opens ${business}.`);
        setStock(null);
        onChanged();
      }
    } catch (err) {
      if (!isStepUpCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="More cards for this shop" labelId={`${id}-title`} onClose={onClose}>
      <p className="mt-3 text-sm text-graphite">
        Every card here opens the page of <span className="font-semibold text-ink">{business}</span>.
      </p>
      <div className="mt-5 grid gap-2" role="radiogroup" aria-label="Kind of card">
        {CHOICES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={choice === c.id}
            onClick={() => {
              setChoice(c.id);
              setError("");
              setResult("");
            }}
            className={cn(
              "flex min-w-0 items-start gap-3 rounded-2xl border p-4 text-left transition-colors",
              choice === c.id ? "border-ink bg-mist" : "border-line hover:border-ink",
            )}
          >
            <c.icon className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
              <span className="block text-sm font-bold">{c.label}</span>
              <span className="block text-xs text-graphite">{c.line}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="mt-5 space-y-4">
        {choice === "same" && (
          <>
            {shopCards.length > 1 && (
              <fieldset>
                <legend className="mb-2 text-sm font-semibold">Which card</legend>
                <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-2xl border border-line">
                  {shopCards.map((c) => (
                    <li key={c.publicId}>
                      <label className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-mist">
                        <input type="radio" name={`${id}-source`} checked={source === c.publicId} onChange={() => setSource(c.publicId)} className="size-4 shrink-0 accent-ink" />
                        <span className="min-w-0 font-mono text-sm font-semibold break-all">{formatId(c.publicId)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}
            {shopCards.length <= 1 && <p className="font-mono text-sm font-semibold">{formatId(source)}</p>}
            <Field label="Copies" htmlFor={`${id}-copies`} hint={`1 to ${MAX_CARDS_PER_ACTION}`}>
              <Input id={`${id}-copies`} type="number" inputMode="numeric" min={1} max={MAX_CARDS_PER_ACTION} value={copies} onChange={(e) => setCopies(e.target.value)} />
            </Field>
            <p className="text-sm text-graphite">Switching this card off stops every copy.</p>
          </>
        )}
        {choice === "new" && (
          <>
            <Field label="How many new cards" htmlFor={`${id}-count`} hint={`1 to ${MAX_CARDS_PER_ACTION}`}>
              <Input id={`${id}-count`} type="number" inputMode="numeric" min={1} max={MAX_CARDS_PER_ACTION} value={count} onChange={(e) => setCount(e.target.value)} />
            </Field>
            <p className="text-sm text-graphite">You get their print file now. Each new card can be switched off on its own.</p>
          </>
        )}
        {choice === "stock" && <StockPicker value={stock} onChange={setStock} />}
      </div>

      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      {result && (
        <p className="mt-1 rounded-2xl bg-ink px-4 py-3 text-sm font-semibold text-paper" role="status">
          {result}
        </p>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Button variant="secondary" onClick={onClose}>
          {result ? "Done" : "Cancel"}
        </Button>
        <Button onClick={() => void run()} disabled={!ready || busy}>
          {busy ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : choice === "same" ? (
            "Download print file"
          ) : choice === "new" ? (
            n ? `Make ${n} ${n === 1 ? "card" : "cards"}` : "Make cards"
          ) : (
            "Add card"
          )}
        </Button>
      </div>
    </Sheet>
  );
}
