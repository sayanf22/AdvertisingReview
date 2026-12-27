"use client";
import { ScanLine, X } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { normalizeCode } from "@/lib/codes";

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/** Pulls the QR ID out of a scanned /q/… or /t/… link, or a typed AR-XXXX-XXXX-XXXX. */
export function idFrom(text: string) {
  const fromUrl = text.match(/\/(?:q|t)\/([0-9A-Za-z]{12})(?:[/?#]|$)/);
  return normalizeCode((fromUrl?.[1] ?? text).replace(/^AR-?/i, "")).slice(0, 12);
}

/**
 * Reads a card's QR with the camera (the browser's BarcodeDetector) and hands back the scanned text.
 * Where the browser can't scan, it says so and the owner types the printed ID instead.
 */
export function CameraScanner({ onClose, onResult }: { onClose: () => void; onResult: (text: string) => void }) {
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
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[70] grid place-items-center bg-ink/80 p-4" onClick={onClose}>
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
