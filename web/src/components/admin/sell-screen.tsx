"use client";

import { Camera, Check, PackageCheck, ScanLine, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Qr } from "@/components/ui/qr";
import { codesFor, setCodeState, useBatches } from "@/lib/admin-store";
import { cn } from "@/lib/cn";
import { isEmail, normalizeEmail } from "@/lib/accounts";
import { formatId, normalizeCode, qrUrl, statusLabel } from "@/lib/codes";
import { PageHead } from "./admin-shell";
import { StatusBadge } from "./status-badge";

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/** Pulls the QR ID out of a scanned /q/… or /t/… link, or a typed AR-XXXX-XXXX-XXXX. */
function idFrom(text: string) {
  const fromUrl = text.match(/\/(?:q|t)\/([0-9A-Za-z]{12})(?:[/?#]|$)/);
  return normalizeCode((fromUrl?.[1] ?? text).replace(/^AR-?/i, "")).slice(0, 12);
}

/**
 * Counter screen: staff scan a card at the moment of sale. Only Sold cards can be claimed by a buyer.
 * Production: POST /api/staff/sell (staff or owner session), audit-logged with who sold it and when.
 */
export function SellScreen() {
  const { batches, overrides } = useBatches();
  const codes = useMemo(() => codesFor(batches, overrides), [batches, overrides]);
  const [input, setInput] = useState("");
  const [scanning, setScanning] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const id = idFrom(input);
  const code = id.length === 12 ? codes.find((c) => c.id === id) : undefined;
  const recent = Object.entries(overrides)
    .filter(([, o]) => o.status === "sold" && o.soldAt)
    .sort((a, b) => (b[1].soldAt ?? "").localeCompare(a[1].soldAt ?? ""))
    .slice(0, 6);

  const [buyer, setBuyer] = useState("");
  const [buyerError, setBuyerError] = useState("");

  // Opened from the Codes list (/sell?id=…): prefill the card.
  useEffect(() => {
    const pre = new URLSearchParams(window.location.search).get("id");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- query string is only readable after mount
    if (pre) setInput(pre.slice(0, 80));
  }, []);

  /**
   * The buyer's email is required: only that email can later request this QR, so someone who saw
   * the card can't claim it. Production: also audit-logged; changing it later needs the owner.
   */
  const sell = () => {
    if (!code || (code.status !== "in_stock" && code.status !== "sold")) return;
    const email = normalizeEmail(buyer);
    if (!isEmail(email)) return setBuyerError("Enter the buyer's email. Only this email can set up the card.");
    const extra = code.status === "sold" ? { soldTo: email } : { soldTo: email, soldAt: new Date().toISOString() };
    if (setCodeState(code.id, "sold", extra, code.status)) {
      setDone(code.id);
      setInput("");
      setBuyer("");
      setBuyerError("");
    }
  };

  return (
    <>
      <PageHead title="Sell" line="Scan a card when it's sold and type the buyer's email. Only that email can set it up." />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <section className="rounded-3xl bg-paper p-5 md:p-7">
          <label htmlFor="sell-id" className="text-sm font-semibold">
            QR ID or scanned link
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="sell-id"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setDone(null);
              }}
              placeholder="AR-XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              maxLength={80}
              className={cn(inputClass, "font-mono uppercase")}
            />
            <Button variant="secondary" onClick={() => setScanning(true)} aria-label="Scan with camera" className="shrink-0">
              <Camera className="size-4" /> <span className="max-sm:hidden">Scan</span>
            </Button>
          </div>

          <AnimatePresence mode="wait">
            {done ? (
              <m.div key="done" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-6 flex items-center gap-4 rounded-2xl bg-ink p-4 text-paper">
                <span className="grid size-10 place-items-center rounded-full bg-paper text-ink">
                  <Check className="size-5" strokeWidth={3} />
                </span>
                <div>
                  <p className="font-bold">Marked as sold</p>
                  <p className="font-mono text-sm text-white/80">{formatId(done)}</p>
                </div>
              </m.div>
            ) : code ? (
              <m.div key={code.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-6 flex flex-col gap-4 rounded-2xl border border-line p-4 sm:flex-row sm:items-center">
                <span className="size-20 shrink-0 rounded-xl border border-line p-1.5">
                  <Qr value={qrUrl(code.id)} className="w-full" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-bold">{formatId(code.id)}</p>
                  <p className="text-xs text-slate">Batch {code.batchId}</p>
                  <StatusBadge status={code.status} className="mt-2" />
                </div>
                {code.status !== "in_stock" && code.status !== "sold" && <p className="text-sm font-semibold text-graphite">Already {statusLabel[code.status].toLowerCase()}.</p>}
              </m.div>
            ) : null}
          </AnimatePresence>
          {code && (code.status === "in_stock" || code.status === "sold") && !done && (
            <div className="mt-4 space-y-3">
              {code.status === "sold" && <p className="text-sm text-graphite">Sold to <span className="font-semibold text-ink">{code.soldTo ?? "no email"}</span>. Enter a new email only if the buyer gave the wrong one.</p>}
              <label htmlFor="buyer-email" className="block text-sm font-semibold">
                Buyer&apos;s email
              </label>
              <input
                id="buyer-email"
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                maxLength={120}
                value={buyer}
                onChange={(e) => (setBuyer(e.target.value), setBuyerError(""))}
                placeholder="buyer@example.com"
                className={inputClass}
              />
              <p className="min-h-5 text-sm font-semibold" role="alert">
                {buyerError}
              </p>
              <Button onClick={sell} className="w-full sm:w-auto">
                <PackageCheck className="size-4" /> {code.status === "sold" ? "Update buyer email" : "Mark as sold"}
              </Button>
              <p className="text-xs text-slate">Only this email can request the card. Tell the buyer to use it when they scan.</p>
            </div>
          )}
          {!code && !done && id.length === 12 && <p className="mt-6 text-sm font-semibold">No card with this ID.</p>}
        </section>

        <section className="rounded-3xl bg-paper p-5 md:p-7">
          <h2 className="text-base font-bold">Sold this session</h2>
          <ul className="mt-4 space-y-2">
            {recent.map(([cid, o]) => (
              <li key={cid} className="flex items-center justify-between gap-3 rounded-2xl bg-mist px-4 py-3">
                <span className="font-mono text-sm font-semibold">{formatId(cid)}</span>
                <span className="text-xs font-medium text-slate">{new Date(o.soldAt!).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
            {recent.length === 0 && <li className="py-8 text-center text-sm font-semibold text-slate">Nothing sold yet.</li>}
          </ul>
        </section>
      </div>

      <AnimatePresence>
        {scanning && (
          <CameraScanner
            onClose={() => setScanning(false)}
            onResult={(text) => {
              setInput(text);
              setScanning(false);
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function CameraScanner({ onClose, onResult }: { onClose: () => void; onResult: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    if (!BD || !navigator.mediaDevices?.getUserMedia) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- capability is only known on the client
      setError("This browser can't scan here. Type the ID printed under the QR instead.");
      return;
    }
    const detector = new BD({ formats: ["qr_code"] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" } })
      .then((s) => {
        stream = s;
        if (!video.current) return;
        video.current.srcObject = s;
        void video.current.play();
        const loop = async () => {
          if (stopped || !video.current) return;
          try {
            const found = await detector.detect(video.current);
            if (found[0]?.rawValue) return onResult(found[0].rawValue);
          } catch {
            /* keep trying */
          }
          raf = requestAnimationFrame(loop);
        };
        loop();
      })
      .catch(() => setError("Camera permission was refused."));
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult]);

  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] grid place-items-center bg-ink/80 p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm overflow-hidden rounded-[2rem] bg-paper" role="dialog" aria-modal="true" aria-label="Scan a card">
        <div className="flex items-center justify-between px-5 py-4">
          <p className="inline-flex items-center gap-2 font-bold">
            <ScanLine className="size-4" /> Scan the card
          </p>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
            <X className="size-5" />
          </button>
        </div>
        {error ? (
          <p className="px-5 pb-6 text-sm font-semibold">{error}</p>
        ) : (
          <video ref={video} className="aspect-square w-full bg-ink object-cover" muted playsInline />
        )}
      </div>
    </m.div>
  );
}
