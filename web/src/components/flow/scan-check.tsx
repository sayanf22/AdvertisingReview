"use client";

import { LoaderCircle, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Turnstile } from "@/components/ui/turnstile";
import { api, errorText } from "@/lib/api";

/**
 * After many unknown QR ids from one network (20 in 10 minutes), card screens ask for a robot check
 * first (D19). Passing it (POST /api/scan/verify) clears that counter and shows the card again.
 *
 * With `slug`, the same check on a live page after 60 unknown page addresses from one network:
 * passing it (POST /api/pages/verify) lets this browser open this one page on this network.
 */
export function ScanCheck({ slug }: { slug?: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  const verify = async (token: string | null) => {
    if (!token || busy) return;
    setBusy(true);
    setError("");
    try {
      if (slug) await api("/api/pages/verify", { method: "POST", body: { slug, turnstileToken: token } });
      else await api("/api/scan/verify", { method: "POST", body: { turnstileToken: token } });
      router.refresh();
    } catch (err) {
      setError(errorText(err));
      setResetKey((k) => k + 1);
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-center py-2 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-mist">
        <ShieldCheck className="size-6" />
      </span>
      <h1 className="mt-5 text-2xl font-extrabold tracking-tight">Quick check</h1>
      <p className="mt-2 max-w-xs text-[0.9375rem] text-slate">
        {slug
          ? "Many page addresses were opened from this network. Confirm you're a person to see this page."
          : "Many codes were opened from this network. Confirm you're a person to see this card."}
      </p>
      <Turnstile action={slug ? "page_check" : "scan_check"} onToken={verify} resetKey={resetKey} className="mt-6 w-full" />
      {busy && <LoaderCircle className="mt-4 size-5 animate-spin text-slate" aria-label="Checking" />}
      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
    </div>
  );
}
