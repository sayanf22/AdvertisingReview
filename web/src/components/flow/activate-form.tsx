"use client";

import { KeyRound, LoaderCircle } from "lucide-react";
import { m, useAnimationControls } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { findAccount, isEmail, normalizeEmail } from "@/lib/accounts";
import { activate } from "@/lib/claims";
import { cn } from "@/lib/cn";
import { formatSetup, normalizeCode, SETUP_LENGTH } from "@/lib/codes";
import { startUserSession } from "@/lib/session";

/**
 * Enter the setup code that was emailed after the owner approved the request.
 * Production: POST /api/claim/activate (Turnstile, per-IP and per-email limits, constant-time HMAC compare).
 */
export function ActivateForm({ email: fixedEmail, onDone, compactTitle }: { email?: string; onDone: (email: string) => void; compactTitle?: boolean }) {
  const id = useId();
  const [email, setEmail] = useState(fixedEmail ?? "");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [dead, setDead] = useState(false);
  const [busy, setBusy] = useState(false);
  const shake = useAnimationControls();

  // DEMO ONLY: stands in for the approval email so the flow can be tried. Never exists in production.
  const demo = isEmail(email) ? findAccount(normalizeEmail(email))?.activation?.code : undefined;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEmail(email)) return setError("Enter the email you used for the request.");
    if (code.length < SETUP_LENGTH) return setError("The setup code has 8 characters.");
    setBusy(true);
    window.setTimeout(() => {
      setBusy(false);
      const r = activate(email, code);
      if ("ok" in r) {
        startUserSession(r.email);
        onDone(r.email);
        return;
      }
      setError(r.error);
      setDead(!!r.dead);
      setCode("");
      shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
    }, 600);
  };

  return (
    <form onSubmit={submit}>
      <span className="grid size-12 place-items-center rounded-full bg-mist">
        <KeyRound className="size-5" />
      </span>
      <h1 className={cn("mt-6 leading-tight font-extrabold tracking-[-0.03em]", compactTitle ? "text-2xl" : "text-3xl")}>Enter your setup code</h1>
      <p className="mt-2 text-[0.9375rem] text-slate">We emailed it when the shop approved your request. It works once and expires in 7 days.</p>

      <div className="mt-7 space-y-4">
        {!fixedEmail && (
          <Field label="Email" htmlFor={`${id}-e`}>
            <Input id={`${id}-e`} type="email" autoComplete="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourshop.in" />
          </Field>
        )}
        <m.div animate={shake}>
          <label htmlFor={`${id}-c`} className="mb-2 block text-sm font-semibold">
            Setup code
          </label>
          <input
            id={`${id}-c`}
            value={formatSetup(code)}
            onChange={(e) => {
              setCode(normalizeCode(e.target.value).slice(0, SETUP_LENGTH));
              setError("");
            }}
            disabled={dead}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="one-time-code"
            autoCorrect="off"
            spellCheck={false}
            maxLength={SETUP_LENGTH + 1}
            placeholder="XXXX-XXXX"
            className={cn(
              "h-16 w-full rounded-2xl border-2 bg-paper px-4 text-center font-mono text-2xl font-bold tracking-[0.2em] uppercase outline-none transition-colors placeholder:text-steel focus:border-ink disabled:opacity-50",
              error ? "border-ink/70 bg-mist" : code ? "border-ink" : "border-line",
            )}
          />
        </m.div>
      </div>
      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy || dead}>
        {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Activate and continue"}
      </Button>
      {demo && !dead && (
        <div className="mt-6 flex items-center justify-between gap-3 rounded-2xl bg-mist px-4 py-3">
          <span className="text-xs font-medium text-graphite">Demo: code from the approval email</span>
          <button type="button" onClick={() => setCode(demo)} className="font-mono text-sm font-bold tracking-[0.15em] hover:underline">
            {formatSetup(demo)}
          </button>
        </div>
      )}
    </form>
  );
}
