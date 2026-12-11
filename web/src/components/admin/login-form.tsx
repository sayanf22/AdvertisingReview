"use client";

import { ArrowLeft, Eye, EyeOff, LoaderCircle, Lock, ShieldCheck } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { CodeInput, useAttemptLimit } from "@/components/ui/code-input";
import { Field, Input } from "@/components/ui/field";
import { isEmail } from "@/lib/accounts";
import { OWNER_BASE } from "@/lib/brand";
import { startOwnerSession } from "@/lib/session";

/** DEMO authenticator code. The real one comes from the owner's authenticator app (TOTP). */
const DEMO_TOTP = "246810";

export function AdminLoginForm() {
  const id = useId();
  const router = useRouter();
  const [step, setStep] = useState<"password" | "totp">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [loading, setLoading] = useState(false);
  const limit = useAttemptLimit(5, 60);

  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isEmail(email) || password.length < 8) {
      setError("Enter your email and a password of at least 8 characters.");
      return;
    }
    setLoading(true);
    window.setTimeout(() => {
      setLoading(false);
      setStep("totp");
    }, 600);
  };

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (limit.lockedFor > 0 || code.length < 6) return;
    setLoading(true);
    window.setTimeout(() => {
      setLoading(false);
      if (code === DEMO_TOTP) {
        startOwnerSession(email.trim().toLowerCase());
        router.replace(OWNER_BASE);
        return;
      }
      const locked = limit.fail();
      setCode("");
      setShake((s) => s + 1);
      setError(locked ? "Too many attempts. Locked for 60 seconds." : `Wrong code. ${limit.attemptsLeft - 1} tries left.`);
    }, 600);
  };

  return (
    <AnimatePresence mode="wait" initial={false}>
      {step === "password" ? (
        <m.form key="pw" onSubmit={submitPassword} exit={{ opacity: 0, x: -16 }} className="mt-10 space-y-5">
          <Field label="Email" htmlFor={`${id}-email`}>
            <Input
              id={`${id}-email`}
              type="email"
              required
              autoComplete="username"
              placeholder="owner@advertisingreview.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Password" htmlFor={`${id}-pw`}>
            <div className="relative">
              <Input
                id={`${id}-pw`}
                type={show ? "text" : "password"}
                required
                minLength={8}
                autoComplete="current-password"
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-12"
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? "Hide password" : "Show password"}
                className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-full text-graphite hover:bg-mist"
              >
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </Field>
          {error && <p className="text-sm font-semibold" role="alert">{error}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={loading}>
            {loading ? <LoaderCircle className="size-5 animate-spin" /> : "Continue"}
          </Button>
          <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-slate">
            <Lock className="size-3.5" /> Demo: any email and an 8+ character password.
          </p>
        </m.form>
      ) : (
        <m.form
          key="totp"
          onSubmit={submitCode}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          className="mt-10 space-y-5"
        >
          <div className="flex items-center gap-3 rounded-2xl bg-mist p-4">
            <ShieldCheck className="size-5 shrink-0" />
            <p className="text-sm font-medium text-graphite">Enter the 6-digit code from your authenticator app.</p>
          </div>
          <CodeInput value={code} onChange={setCode} error={!!error} shakeKey={shake} disabled={limit.lockedFor > 0} label="Authenticator code" autoFocus />
          <p className="h-5 text-sm font-semibold" role="alert">
            {limit.lockedFor > 0 ? `Locked. Try again in ${limit.lockedFor}s.` : error}
          </p>
          <Button type="submit" size="lg" className="w-full" disabled={loading || code.length < 6 || limit.lockedFor > 0}>
            {loading ? <LoaderCircle className="size-5 animate-spin" /> : "Sign in"}
          </Button>
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                setStep("password");
                setError("");
              }}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink"
            >
              <ArrowLeft className="size-4" /> Back
            </button>
            <button type="button" onClick={() => setCode(DEMO_TOTP)} className="font-mono text-xs font-semibold text-slate hover:text-ink">
              Demo code {DEMO_TOTP}
            </button>
          </div>
        </m.form>
      )}
    </AnimatePresence>
  );
}
