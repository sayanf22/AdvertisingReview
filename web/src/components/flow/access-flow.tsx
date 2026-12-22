"use client";

import { ArrowRight, Ban, Clock, LoaderCircle, LockKeyhole, ScanLine } from "lucide-react";
import { AnimatePresence, m, useAnimationControls } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAttemptLimit } from "@/components/ui/code-input";
import { Field, Input } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { signIn } from "@/lib/auth";
import { qrState } from "@/lib/claims";
import { allCodes, demoCode as demoCard } from "@/lib/codes";
import { DEMO_PASSWORD } from "@/lib/password";
import { ApprovalCodeForm } from "./activate-form";

type Step = "signin" | "pending" | "blocked" | "needs-code";

const demoAccounts = [
  { email: "mehra@demo.in", note: "Business" },
  { email: "spice@demo.in", note: "QR Menu" },
  { email: "first@demo.in", note: "First sign-in" },
];

/**
 * Email + password sign-in. One generic error for an unknown email or a wrong password, so the form
 * can't be used to find accounts. The account state (waiting, paused, approval code still needed) is
 * shown only after the right password. /login never signs anyone up: accounts start only from the
 * card code on a sold card, and the owner approves each one.
 * Limits are shown here and enforced on the server (5 failures per 15 min per account and per IP).
 */
export function AccessFlow({ onSignedIn, showDemo }: { onSignedIn: (email: string) => void; showDemo?: boolean }) {
  const id = useId();
  const [step, setStep] = useState<Step>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const limit = useAttemptLimit(5, 60);
  const shake = useAnimationControls();
  // DEMO: the first card that is still Sold in this browser, so "scan a new card" always works.
  const [demoCardId, setDemoCardId] = useState(demoCard.id);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- demo state lives in localStorage
    if (showDemo) setDemoCardId(allCodes.find((c) => qrState(c.id) === "sold")?.id ?? demoCard.id);
  }, [showDemo]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (limit.lockedFor > 0) return;
    setLoading(true);
    setError("");
    const r = await signIn(email, password);
    setLoading(false);
    if ("ok" in r) return onSignedIn(r.email);
    if ("state" in r) {
      setEmail(r.email);
      setPassword("");
      return setStep(r.state);
    }
    const locked = limit.fail();
    setPassword("");
    shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
    setError(locked ? "Too many attempts. Locked for 60 seconds." : `${r.error} ${limit.attemptsLeft - 1} tries left.`);
  };

  const back = () => {
    setStep("signin");
    setError("");
  };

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
            <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
              {limit.lockedFor > 0 ? `Locked. Try again in ${limit.lockedFor}s.` : error}
            </p>
            <Button type="submit" size="lg" className="mt-3 w-full" disabled={loading || limit.lockedFor > 0 || !email || !password}>
              {loading ? (
                <LoaderCircle className="size-5 animate-spin" />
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
            {showDemo && (
              <div className="mt-6 rounded-2xl bg-mist p-4">
                <Link href={`/q/${demoCardId}`} className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3 py-2.5 text-xs font-semibold hover:border-ink">
                  <span className="min-w-0">Demo: scan a new card</span>
                  <ArrowRight className="size-3.5 shrink-0" />
                </Link>
                <p className="text-xs font-semibold text-graphite">
                  Demo accounts · password <span className="font-mono text-ink">{DEMO_PASSWORD}</span>
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {demoAccounts.map((d) => (
                    <button
                      key={d.email}
                      type="button"
                      onClick={() => {
                        setEmail(d.email);
                        setPassword(DEMO_PASSWORD);
                      }}
                      className="rounded-full border border-line bg-paper px-3 py-1.5 text-xs font-semibold hover:border-ink"
                    >
                      {d.email} <span className="text-slate">· {d.note}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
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
