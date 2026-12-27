"use client";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { qrUrl } from "@/lib/codes";
import { QrDownload } from "./qr-download";

/** Copy the QR link, download the QR, or preview what a scan shows. */
export function CodeActions({ id, title }: { id: string; title?: string | null }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(qrUrl(id));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <span className="inline-flex items-center">
      <button type="button" onClick={copy} aria-label="Copy QR link" title="Copy QR link" className="grid size-9 place-items-center rounded-full text-graphite hover:bg-mist hover:text-ink">
        {copied ? <Check className="size-4" strokeWidth={3} /> : <Copy className="size-4" />}
      </button>
      <QrDownload id={id} title={title} />
      {/* A new tab keeps the console open. /setup answers like a scan but never counts one (/q would). */}
      <a
        href={`/setup/${id}`}
        target="_blank"
        rel="noopener"
        aria-label="Preview what a scan shows"
        title="Preview what a scan shows"
        className="grid size-9 place-items-center rounded-full text-graphite hover:bg-mist hover:text-ink"
      >
        <ExternalLink className="size-4" />
      </a>
    </span>
  );
}
