"use client";

import { LoaderCircle, MailCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CodeInput } from "@/components/ui/code-input";
import { resendByUser, verifyApprovalCode } from "@/lib/claims";

const mask = (e: string) => {
  const [u = "", d = ""] = e.split("@");
  return `${u.slice(0, 1)}${"•".repeat(Math.max(2, u.length - 1))}@${d}`;
};

/**
 * Shown after the right password on an approved account that hasn't entered its approval code.
 * Needing both the password and the emailed code means neither alone can open the account.
 * The password step set a short "pending verification" cookie (15 minutes); this form posts to
 * POST /api/auth/verify-approval with it (5 tries per code, 10 per network per hour). The right code
 * binds the card for good and the server starts the session.
 */
export function ApprovalCodeForm({ email, onDone }: { email: string; onDone: (email: string) => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [dead, setDead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [waitFor, setWaitFor] = useState(0);

  useEffect(() => {
    if (waitFor <= 0) return;
    const t = window.setTimeout(() => setWaitFor((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [waitFor]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < 6 || dead || busy) return;
    setBusy(true);
    const r = await verifyApprovalCode(code);
    setBusy(false);
    if ("ok" in r) {
      onDone(r.email);
      return;
    }
    setCode("");
    setShake((s) => s + 1);
    setDead(!!r.dead);
    setError(r.error);
  };

  const resend = async () => {
    const r = await resendByUser();
    setWaitFor(r.waitFor);
    if ("ok" in r) {
      setDead(false);
      setError("");
      setCode("");
    } else setError(r.error);
  };

  return (
    <form onSubmit={submit}>
      <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
        <MailCheck className="size-5" />
      </span>
      <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">You&apos;re approved</h1>
      <p className="mt-2 text-[0.9375rem] text-slate">
        Enter the 6-digit code we emailed to <span className="font-semibold text-ink">{mask(email)}</span>. You only need it once.
      </p>
      <div className="mt-8">
        <CodeInput value={code} onChange={(v) => (setCode(v), setError(""))} error={!!error} shakeKey={shake} disabled={dead} label="Approval code" autoFocus />
      </div>
      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy || dead || code.length < 6}>
        {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Verify and continue"}
      </Button>
      <button type="button" onClick={resend} disabled={waitFor > 0} className="mt-5 w-full text-center text-sm font-semibold text-graphite hover:text-ink disabled:text-slate">
        {waitFor > 90 ? `Send a new code in ${Math.ceil(waitFor / 60)} min` : waitFor > 0 ? `Send a new code in ${waitFor}s` : "Didn't get it? Send a new code"}
      </button>
    </form>
  );
}
