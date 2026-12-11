"use client";

import { ArrowLeft, ArrowRight, Ban, Clock, LoaderCircle, Mail, QrCode, RefreshCw, UserRound } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { CodeInput, demoCode, useAttemptLimit } from "@/components/ui/code-input";
import { Field, Input } from "@/components/ui/field";
import { findAccount, isEmail, normalizeEmail, today, updateAccount, upsertAccount } from "@/lib/accounts";
import { setCodeState } from "@/lib/admin-store";
import { startUserSession } from "@/lib/session";

type Step = "email" | "code" | "details" | "pending" | "blocked" | "no-account" | "has-qr";

const mask = (e: string) => {
  const [u = "", d = ""] = e.split("@");
  return `${u.slice(0, 1)}${"•".repeat(Math.max(2, u.length - 1))}@${d}`;
};

const demoAccounts = [
  { email: "mehra@demo.in", note: "Approved" },
  { email: "new.shop@demo.in", note: "Pending" },
  { email: "fitzone@demo.in", note: "Suspended" },
];

/**
 * Email sign-in with owner approval, without account enumeration:
 * the same "check your email" step is shown for every address, and the account state
 * (approved, pending, suspended, none) is revealed only after the emailed code is verified.
 * New accounts can only be created from a sold QR (`qrId`); /login never signs anyone up.
 */
export function AccessFlow({ qrId, onSignedIn, onPending, showDemo }: { qrId?: string; onSignedIn: (email: string) => void; onPending?: () => void; showDemo?: boolean }) {
  const id = useId();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState("");
  const [code, setCode] = useState("");
  const [shake, setShake] = useState(0);
  const [resendIn, setResendIn] = useState(0);
  const [req, setReq] = useState({ ownerName: "", businessName: "", phone: "" });
  const limit = useAttemptLimit(5, 60);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  const sendCode = () => {
    setSent(demoCode());
    setCode("");
    setResendIn(30);
    setStep("code");
  };

  const submitEmail = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isEmail(email)) return setError("Enter a valid email address.");
    setEmail(normalizeEmail(email));
    setLoading(true);
    window.setTimeout(() => {
      setLoading(false);
      sendCode();
    }, 600);
  };

  /** Runs only after the email code is verified. */
  const route = () => {
    const acc = findAccount(email);
    if (!acc) return setStep(qrId ? "details" : "no-account");
    if (acc.status === "pending") return setStep("pending");
    if (acc.status !== "approved") return setStep("blocked");
    if (qrId) {
      if (acc.qrId && acc.qrId !== qrId) return setStep("has-qr");
      updateAccount(email, { qrId });
      setCodeState(qrId, "active", { accountEmail: email }, "sold");
    }
    startUserSession(email);
    onSignedIn(email);
  };

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < 6 || limit.lockedFor > 0) return;
    setLoading(true);
    window.setTimeout(() => {
      setLoading(false);
      if (code === sent) return route();
      const locked = limit.fail();
      setCode("");
      setShake((s) => s + 1);
      setError(locked ? "Too many attempts. Locked for 60 seconds." : `Wrong code. ${limit.attemptsLeft - 1} tries left.`);
    }, 600);
  };

  const submitDetails = (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrId) return;
    const name = req.ownerName.trim();
    const business = req.businessName.trim();
    if (name.length < 2 || business.length < 2) return setError("Add your name and business name.");
    if (req.phone && !/^\+?[\d\s-]{8,16}$/.test(req.phone.trim())) return setError("Check the phone number.");
    upsertAccount({ email, ownerName: name.slice(0, 60), businessName: business.slice(0, 60), phone: req.phone.trim() || undefined, qrId, status: "pending", source: "request", createdAt: today() });
    setCodeState(qrId, "claim_pending", { accountEmail: email }, "sold");
    setError("");
    setStep("pending");
    onPending?.();
  };

  const back = () => {
    setStep("email");
    setError("");
  };

  return (
    <AnimatePresence mode="wait" initial={false}>
      <m.div key={step} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.3 }}>
        {step === "email" && (
          <form onSubmit={submitEmail}>
            <Icon>
              <Mail className="size-5" />
            </Icon>
            <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">{qrId ? "Your email" : "Sign in with email"}</h1>
            <p className="mt-2 text-[0.9375rem] text-slate">We&apos;ll send you a 6-digit code.</p>
            <Field label="Email" htmlFor={`${id}-email`} className="mt-8">
              <Input id={`${id}-email`} type="email" autoComplete="email" autoFocus maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourshop.in" />
            </Field>
            <Err text={error} />
            <Button type="submit" size="lg" className="mt-4 w-full" disabled={loading}>
              {loading ? (
                <LoaderCircle className="size-5 animate-spin" />
              ) : (
                <>
                  Send code <ArrowRight className="size-4" />
                </>
              )}
            </Button>
            {showDemo && (
              <div className="mt-6 rounded-2xl bg-mist p-4">
                <p className="text-xs font-semibold text-graphite">Demo accounts</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {demoAccounts.map((d) => (
                    <button key={d.email} type="button" onClick={() => setEmail(d.email)} className="rounded-full border border-line bg-paper px-3 py-1.5 text-xs font-semibold hover:border-ink">
                      {d.email} <span className="text-slate">· {d.note}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </form>
        )}

        {step === "code" && (
          <form onSubmit={submitCode}>
            <Icon>
              <Mail className="size-5" />
            </Icon>
            <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Check your email</h1>
            <p className="mt-2 text-[0.9375rem] text-slate">
              If <span className="font-semibold text-ink">{mask(email)}</span> can receive mail, a code is on its way. It expires in 10 minutes.
            </p>
            <div className="mt-8">
              <CodeInput value={code} onChange={setCode} error={!!error} shakeKey={shake} disabled={limit.lockedFor > 0} label="Email code" autoFocus />
            </div>
            <Err text={limit.lockedFor > 0 ? `Locked. Try again in ${limit.lockedFor}s.` : error} />
            <Button type="submit" size="lg" className="mt-4 w-full" disabled={loading || code.length < 6 || limit.lockedFor > 0}>
              {loading ? <LoaderCircle className="size-5 animate-spin" /> : "Verify"}
            </Button>
            <div className="mt-5 flex items-center justify-between">
              <BackBtn onClick={back} />
              <button
                type="button"
                disabled={resendIn > 0}
                onClick={() => {
                  sendCode();
                  setError("");
                }}
                className="text-sm font-semibold text-graphite hover:text-ink disabled:text-slate"
              >
                {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
              </button>
            </div>
            <DemoCode code={sent} onUse={() => setCode(sent)} />
          </form>
        )}

        {step === "details" && (
          <form onSubmit={submitDetails}>
            <Icon>
              <UserRound className="size-5" />
            </Icon>
            <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">About you</h1>
            <p className="mt-2 text-[0.9375rem] text-slate">The shop checks these before approving your page.</p>
            <div className="mt-8 space-y-4">
              <Field label="Your name" htmlFor={`${id}-n`}>
                <Input id={`${id}-n`} value={req.ownerName} maxLength={60} autoComplete="name" onChange={(e) => setReq({ ...req, ownerName: e.target.value })} autoFocus />
              </Field>
              <Field label="Business or page name" htmlFor={`${id}-b`}>
                <Input id={`${id}-b`} value={req.businessName} maxLength={60} onChange={(e) => setReq({ ...req, businessName: e.target.value })} />
              </Field>
              <Field label="Phone" htmlFor={`${id}-p`} hint="Optional">
                <Input id={`${id}-p`} type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={req.phone} onChange={(e) => setReq({ ...req, phone: e.target.value })} />
              </Field>
            </div>
            <Err text={error} />
            <Button type="submit" size="lg" className="mt-4 w-full">
              Send for approval
            </Button>
          </form>
        )}

        {step === "pending" && (
          <Notice icon={<Clock className="size-7" />} title="Waiting for approval" dark>
            The shop will review <span className="font-semibold text-ink">{email}</span>. You&apos;ll get an email once it&apos;s approved.
            <div className="mt-8 grid w-full gap-3">
              <Button size="lg" variant="secondary" onClick={() => route()}>
                <RefreshCw className="size-4" /> Check again
              </Button>
            </div>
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

        {step === "no-account" && (
          <Notice icon={<QrCode className="size-7" />} title="No account yet">
            To sign up, scan the QR on the card you bought and follow the steps.
            <Button size="lg" variant="secondary" className="mt-8 w-full" onClick={back}>
              Use another email
            </Button>
          </Notice>
        )}

        {step === "has-qr" && (
          <Notice icon={<QrCode className="size-7" />} title="Already linked">
            This email already has a QR. Each account keeps one QR. Please contact the shop.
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

function Icon({ children }: { children: React.ReactNode }) {
  return <span className="grid size-12 place-items-center rounded-full bg-mist">{children}</span>;
}

function Err({ text }: { text: string }) {
  return (
    <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
      {text}
    </p>
  );
}

function BackBtn({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink">
      <ArrowLeft className="size-4" /> Back
    </button>
  );
}

function DemoCode({ code, onUse }: { code: string; onUse: () => void }) {
  return (
    <div className="mt-6 flex items-center justify-between gap-3 rounded-2xl bg-mist px-4 py-3">
      <span className="text-xs font-medium text-graphite">Demo: emailed code</span>
      <button type="button" onClick={onUse} className="font-mono text-sm font-bold tracking-[0.2em] hover:underline">
        {code}
      </button>
    </div>
  );
}
