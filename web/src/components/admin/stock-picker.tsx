"use client";
import { Camera, Search } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { formatId } from "@/lib/codes";
import { listCodes, useDebounced, useLoad, type OwnerCodeRow } from "@/lib/owner-api";
import { CameraScanner, idFrom } from "./camera-scanner";

/** A scanned or pasted card link (/q/… or /t/…) is searched as its ID. */
const searchText = (text: string) => (/\/(?:q|t)\//i.test(text) ? idFrom(text) : text.trim()).slice(0, 100);

/**
 * Picks a card that is in stock: search by ID or batch, or scan the card with the camera, then tap it in
 * the list. Only In stock cards are listed; the server checks the card again when the action runs.
 */
export function StockPicker({ value, onChange, label = "Card in stock" }: { value: OwnerCodeRow | null; onChange: (card: OwnerCodeRow | null) => void; label?: string }) {
  const id = useId();
  const [text, setText] = useState("");
  const [scanning, setScanning] = useState(false);
  const [note, setNote] = useState("");
  const q = useDebounced(searchText(text));
  const { data, error, loading } = useLoad(`stock:${q}`, () => listCodes({ status: "in_stock", q: q || undefined, limit: 8 }));
  const matches = data?.codes ?? [];

  // The camera keeps running while the scanner is open, so its callbacks must not change on re-render.
  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  });
  const scanned = useCallback((raw: string) => {
    const publicId = idFrom(raw);
    setScanning(false);
    setText(publicId);
    setNote("");
    listCodes({ status: "in_stock", q: publicId, limit: 8 })
      .then((r) => {
        const hit = r.codes.find((c) => c.publicId === publicId);
        if (hit) change.current(hit);
        else setNote("This card isn't in stock. Scan or pick another one.");
      })
      .catch(() => setNote("Couldn't look up this card. Pick it from the list."));
  }, []);
  const closeScanner = useCallback(() => setScanning(false), []);

  return (
    <div className="space-y-2">
      <label htmlFor={`${id}-q`} className="text-sm font-semibold">
        {label}
      </label>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input
            id={`${id}-q`}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNote("");
            }}
            placeholder="Search ID or batch"
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            className={cn(inputClass, "pl-11")}
          />
        </div>
        <Button variant="secondary" onClick={() => setScanning(true)} aria-label="Scan with camera" title="Scan with camera" className="h-12 shrink-0 px-4">
          <Camera className="size-4" />
        </Button>
      </div>
      <fieldset>
        <legend className="sr-only">Cards in stock</legend>
        {matches.length > 0 ? (
          <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-2xl border border-line">
            {matches.map((c) => (
              <li key={c.publicId}>
                <label className="flex min-w-0 cursor-pointer items-center gap-3 px-4 py-3 hover:bg-mist">
                  <input
                    type="radio"
                    name={`${id}-card`}
                    value={c.publicId}
                    checked={value?.publicId === c.publicId}
                    onChange={() => onChange(c)}
                    className="size-4 shrink-0 accent-ink"
                  />
                  <span className="min-w-0 flex-1 font-mono text-sm font-semibold break-all">{formatId(c.publicId)}</span>
                  <span className="shrink-0 text-xs text-slate">{c.batch.code}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl bg-mist px-4 py-3 text-sm font-semibold text-slate">
            {loading ? "Loading…" : error ? error : q ? "No card in stock matches." : "No cards in stock. Mark a printed batch as in stock first."}
          </p>
        )}
      </fieldset>
      {note && (
        <p className="text-sm font-semibold" role="alert">
          {note}
        </p>
      )}
      <p className="text-sm text-graphite" aria-live="polite">
        {value ? (
          <>
            Chosen: <span className="font-mono font-semibold text-ink">{formatId(value.publicId)}</span>
          </>
        ) : (
          "No card chosen yet."
        )}
      </p>
      <AnimatePresence>{scanning && <CameraScanner onClose={closeScanner} onResult={scanned} />}</AnimatePresence>
    </div>
  );
}
