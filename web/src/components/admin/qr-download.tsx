"use client";
import { Download, QrCode } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Qr } from "@/components/ui/qr";
import { formatId, qrUrl } from "@/lib/codes";
import { downloadQr } from "@/lib/qr-file";
import { Sheet } from "./card-dialogs";

/**
 * "Download QR" for one card: its QR as PNG or SVG, to print it again. The QR is the card's /q link, so
 * it opens whatever the card opens, for as long as the card is on.
 */
export function QrDownload({ id, title }: { id: string; title?: string | null }) {
  const labelId = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Download QR"
        title="Download QR"
        className="grid size-9 place-items-center rounded-full text-graphite hover:bg-mist hover:text-ink"
      >
        <QrCode className="size-4" />
      </button>
      <AnimatePresence>
        {open && (
          <Sheet title="Download QR" labelId={labelId} onClose={() => setOpen(false)}>
            <div className="mx-auto mt-5 w-full max-w-[14rem] rounded-[1.5rem] border border-line p-4">
              <Qr value={qrUrl(id)} className="w-full" />
            </div>
            <p className="mt-4 text-center font-mono text-base font-bold break-all">{formatId(id)}</p>
            {title && <p className="mt-1 text-center text-sm break-words text-slate">{title}</p>}
            <p className="mt-3 text-center text-sm text-graphite">The same QR as the printed card. SVG is best for printing.</p>
            <div className="mt-6 grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => void downloadQr(id, "png")}>
                <Download className="size-4" /> PNG
              </Button>
              <Button variant="secondary" onClick={() => void downloadQr(id, "svg")}>
                <Download className="size-4" /> SVG
              </Button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </>
  );
}
