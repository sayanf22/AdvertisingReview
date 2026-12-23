"use client";

import { Check, Copy, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { qrUrl } from "@/lib/codes";

/** Copy the QR link or open what it shows. Card codes are never shown in the console. */
export function CodeActions({ id }: { id: string }) {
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
      {/* No prefetch: a prefetch of /q would reach the scan handler for every card on the screen. */}
      <Link href={`/q/${id}`} prefetch={false} aria-label="Open what this QR shows" title="Open" className="grid size-9 place-items-center rounded-full text-graphite hover:bg-mist hover:text-ink">
        <ExternalLink className="size-4" />
      </Link>
    </span>
  );
}
