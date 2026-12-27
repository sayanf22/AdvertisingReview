"use client";

import { ArrowRight, Ban, Clock, LoaderCircle, LockKeyhole, ScanLine } from "lucide-react";
import { AnimatePresence, m, useAnimationControls } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAttemptLimit } from "@/components/ui/code-input";
import { Field, Input } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Turnstile } from "@/components/ui/turnstile";
import { signIn } from "@/lib/auth";
import { ApprovalCodeForm } from "./activate-form";

type Step = "signin" | "pending" | "blocked" | "needs-code";

/**
 * Email + password sign-in (POST /api/auth/sign-in/account). One generic error for an unknown email or
 * a wrong password, so the form can't be used to find accounts. The account state (waiting, paused,
 * approval code still needed) is shown only after the right password. /login never signs anyone up:
 * accounts start only from a sign-up request sent from a card in stock, and the owner approves each one.
 * The server asks for the robot check after 3 failures and pauses sign-in after 5 (per account and per
 * network); the countdown here only shows it.
 */
export function AccessFlow({ onSignedIn }: { onSignedIn: (email: string) => void }) {
  const id = useId();
  const [step, setStep] = useState<Step>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [needCheck, setNeedCheck] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [pausedFor, setPausedFor] = useState(0);
  const limit = useAttemptLimit(5, 60);
  const shake = useAnimationControls();

  useEffect(() => {
    if (pausedFor <= 0) return;
    const t = window.setTimeout(() => setPausedFor((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [pausedFor]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (limit.lockedFor > 0 || pausedFor > 0 || (needCheck && !token)) return;
    setLoading(true);
    setError("");
    const r = await signIn(email, password, needCheck ? (token ?? undefined) : undefined);
    if (needCheck) {
      setToken(null);
      setResetKey((k) => k + 1);
    }
    setLoading(false);
    if ("ok" in r) return onSignedIn(r.email);
    if ("state" in r) {
      setEmail(r.email);
      setPassword("");
      return setStep(r.state);
    }
    if (r.turnstile) {
      setNeedCheck(true);
      setError(r.error);
      return;
    }
    setPassword("");
    shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
    if (r.retryAfter) {
      setPausedFor(r.retryAfter);
      setError(r.error);
      return;
    }
    const locked = limit.fail();
    setError(locked ? "Too many attempts. Locked for 60 seconds." : `${r.error} ${limit.attemptsLeft - 1} tries left.`);
  };

  const back = () => {
    setStep("signin");
    setError("");
  };

  const waiting = limit.lockedFor > 0 ? limit.lockedFor : pausedFor;

  return (
    <AnimatePresence mode="wait" initial={false}>
      <m.div key={step} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.3 }}>
        {step === "signin" && (
          <form onSubmit={submit}>
            <span className="grid size-12 place-items-center rounded-full bg-mist">
              <LockKeyhole className="size-5" />
            </span>
            <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Sign in</h1>
            <p className="mt-2 text-[0.9375rem] text-slate">Use the email and password you chose when you set up your card.</p>
            <m.div animate={shake} className="mt-8 space-y-4">
              <Field label="Email" htmlFor={`${id}-email`}>
                <Input id={`${id}-email`} type="email" inputMode="email" autoComplete="username" autoCapitalize="none" autoFocus maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourshop.in" />
              </Field>
              <Field
                label="Password"
                htmlFor={`${id}-pw`}
                hint={
                  <Link href="/forgot-password" className="font-semibold text-ink hover:underline">
                    Forgot password?
                  </Link>
                }
              >
                <PasswordInput id={`${id}-pw`} value={password} onChange={setPassword} autoComplete="current-password" />
              </Field>
            </m.div>
            {needCheck && <Turnstile action="sign_in" onToken={setToken} resetKey={resetKey} className="mt-4" />}
            <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
              {limit.lockedFor > 0 ? `Locked. Try again in ${limit.lockedFor}s.` : error}
            </p>
            <Button type="submit" size="lg" className="mt-3 w-full" disabled={loading || waiting > 0 || !email || !password || (needCheck && !token)}>
              {loading ? (
                <LoaderCircle className="size-5 animate-spin" />
              ) : pausedFor > 0 ? (
                `Try again in ${pausedFor > 90 ? `${Math.ceil(pausedFor / 60)} min` : `${pausedFor}s`}`
              ) : (
                <>
                  Sign in <ArrowRight className="size-4" />
                </>
              )}
            </Button>
            <div className="mt-5 flex items-center gap-3 rounded-2xl bg-mist px-4 py-3 text-sm font-medium text-graphite">
              <ScanLine className="size-4 shrink-0 text-ink" />
              <span className="min-w-0 flex-1">New card? Scan the QR on it to create your account. There is no sign-up here.</span>
            </div>
          </form>
        )}

        {step === "needs-code" && <ApprovalCodeForm email={email} onDone={onSignedIn} />}

        {step === "pending" && (
          <Notice icon={<Clock className="size-7" />} title="Waiting for approval" dark>
            The shop is reviewing <span className="font-semibold text-ink">{email}</span>. Once it&apos;s approved, we&apos;ll email you a 6-digit code. Sign in again then.
            <Button size="lg" variant="secondary" className="mt-8 w-full" onClick={back}>
              Back
            </Button>
          </Notice>
        )}

        {step === "blocked" && (
          <Notice icon={<Ban className="size-7" />} title="Access not available">
            This account is paused. Please contact the shop.
            <Button size="lg" variant="secondary" className="mt-8 w-full" onClick={back}>
              Use another email
            </Button>
          </Notice>
        )}
      </m.div>
    </AnimatePresence>
  );
}

function Notice({ icon, title, children, dark }: { icon: React.ReactNode; title: string; children: React.ReactNode; dark?: boolean }) {
  return (
    <div className="flex flex-col items-center py-2 text-center">
      <span className={dark ? "relative grid size-16 place-items-center rounded-full bg-ink text-paper" : "grid size-16 place-items-center rounded-full bg-mist"}>
        {dark && <span className="absolute inset-0 animate-ripple rounded-full border-2 border-ink" />}
        {icon}
      </span>
      <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em]">{title}</h1>
      <div className="mt-2 w-full text-[0.9375rem] text-slate">{children}</div>
    </div>
  );
}
