"use client";

import { ArrowRight, Check, Clock, KeyRound, LoaderCircle, MailCheck, PackageCheck, UserRound } from "lucide-react";
import { AnimatePresence, m, useAnimationControls } from "motion/react";
import { useEffect, useId, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Qr } from "@/components/ui/qr";
import { Turnstile } from "@/components/ui/turnstile";
import { WatchButton } from "@/components/guide/watch-button";
import { brand } from "@/lib/brand";
import { checkCardCode, requestSignup, SIGNUPS_PER_CARD } from "@/lib/claims";
import { cn } from "@/lib/cn";
import { CARD_CODE_LENGTH, formatCardCode, formatId, normalizeCode, qrUrl } from "@/lib/codes";
import { customerGuide } from "@/lib/guide/customer";
import { passwordProblem } from "@/lib/password";
import { CardNotice } from "./card-notice";

const steps = ["Card code", "Sign up", "Approval"];
type Step = "intro" | "code" | "signup" | "sent" | "held";

const introSteps = [
  { icon: KeyRound, title: "Card code", line: "Scratch the panel on the back of the card" },
  { icon: UserRound, title: "Create your account", line: "Email and password, sent to the shop" },
  { icon: MailCheck, title: "Approval, then build", line: "We email a code. Sign in and set up your page" },
];

/**
 * What a Sold card opens (/setup/{id} renders it only for Sold cards): card code (printed on the back)
 * → sign-up (email + password) → sent to the owner. There is no other way to sign up.
 * POST /api/claim/code returns a 30-minute HttpOnly claim ticket for this card; POST /api/claim/signup
 * needs that ticket (docs/qr-claim-implementation-plan.md section 4). Both need the robot check, and
 * the limits shown here are enforced on the server.
 */
export function ClaimFlow({ qrId, lockedFor: lockedAtStart = 0 }: { qrId: string; lockedFor?: number }) {
  const id = useId();
  const [step, setStep] = useState<Step>("intro");
  const [code, setCode] = useState("");
  const [form, setForm] = useState({ email: "", password: "", password2: "", ownerName: "", businessName: "", phone: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lockedFor, setLockedFor] = useState(lockedAtStart);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const shake = useAnimationControls();

  useEffect(() => {
    if (lockedFor <= 0) return;
    const t = window.setTimeout(() => setLockedFor((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [lockedFor]);

  const fail = (msg: string) => {
    setError(msg);
    shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
  };

  /** Robot-check tokens work once: ask for a new one after every request. */
  const spendToken = () => {
    setToken(null);
    setResetKey((k) => k + 1);
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < CARD_CODE_LENGTH || lockedFor > 0 || !token || busy) return;
    setBusy(true);
    const r = await checkCardCode(qrId, code, token);
    spendToken();
    setBusy(false);
    if ("ok" in r) {
      setError("");
      setStep("signup");
      return;
    }
    setCode("");
    if (r.held) return setStep("held");
    if (r.lockedFor) setLockedFor(r.lockedFor);
    fail(r.error);
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => (setForm((f) => ({ ...f, [k]: e.target.value })), setError(""));

  const submitSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const problem = passwordProblem(form.password, { email: form.email, name: form.ownerName, business: form.businessName });
    if (problem) return fail(problem);
    if (form.password !== form.password2) return fail("The two passwords don't match.");
    if (!token) return fail("Please complete the robot check and try again.");
    setBusy(true);
    const r = await requestSignup({ ...form, turnstileToken: token });
    spendToken();
    setBusy(false);
    if ("ok" in r) {
      setStep("sent");
      return;
    }
    if (r.restart) {
      // The claim ticket is gone (expired, used or the card changed): start again from the card code.
      setCode("");
      setStep(r.held ? "held" : "code");
    }
    fail(r.error);
  };

  if (step === "held") return <CardNotice kind="held" qrId={qrId} />;

  if (step === "intro") {
    return (
      <div>
        <div className="flex items-center gap-4">
          <div className="size-20 shrink-0 rounded-2xl border border-line p-2">
            <Qr value={qrUrl(qrId)} className="w-full" />
          </div>
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-[0.6875rem] font-semibold text-paper">
              <PackageCheck className="size-3.5 shrink-0" /> New card
            </span>
            <p className="mt-2 truncate font-mono text-sm font-semibold">{formatId(qrId)}</p>
          </div>
        </div>
        <h1 className="mt-8 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Set up your card.</h1>
        <ol className="mt-7 space-y-2">
          {introSteps.map((s, i) => (
            <li key={s.title} className="flex items-center gap-4 rounded-2xl border border-line p-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-mist">
                <s.icon className="size-[1.1rem]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{s.title}</span>
                <span className="block text-[0.8125rem] text-slate">{s.line}</span>
              </span>
              <span className="text-xs font-semibold text-slate tabular-nums">0{i + 1}</span>
            </li>
          ))}
        </ol>
        <Button size="lg" className="mt-8 w-full" onClick={() => setStep("code")}>
          Start setup <ArrowRight className="size-4" />
        </Button>
        <div className="mt-2">
          <WatchButton steps={customerGuide} from="c-scan" />
        </div>
        <p className="mt-4 text-center text-xs font-medium text-slate">Only use this page on {brand.domain}</p>
      </div>
    );
  }

  const at = step === "code" ? 0 : step === "signup" ? 1 : 2;

  return (
    <div>
      <ol className="mb-8 grid grid-cols-3 gap-2" aria-label="Setup progress">
        {steps.map((s, i) => (
          <li key={s} aria-current={i === at ? "step" : undefined}>
            <span className={cn("block h-1 rounded-full transition-colors duration-500", i <= at ? "bg-ink" : "bg-cloud")} />
            <span className={cn("mt-2 flex items-center gap-1 text-xs font-semibold", i <= at ? "text-ink" : "text-slate")}>
              {i < at && <Check className="size-3 shrink-0" strokeWidth={3} />} {s}
            </span>
          </li>
        ))}
      </ol>

      <AnimatePresence mode="wait" initial={false}>
        <m.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.28 }}>
          {step === "code" && (
            <form onSubmit={submitCode}>
              <span className="grid size-12 place-items-center rounded-full bg-mist">
                <KeyRound className="size-5" />
              </span>
              <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Enter your card code</h1>
              <p className="mt-2 text-[0.9375rem] text-slate">Scratch the panel on the back of your card to see the 8-character code.</p>
              <p className="mt-1 font-mono text-xs font-semibold text-graphite">{formatId(qrId)}</p>
              <m.div animate={shake} className="mt-7">
                <label htmlFor={`${id}-c`} className="sr-only">
                  Card code
                </label>
                <input
                  id={`${id}-c`}
                  value={formatCardCode(code)}
                  onChange={(e) => (setCode(normalizeCode(e.target.value).slice(0, CARD_CODE_LENGTH)), setError(""))}
                  disabled={lockedFor > 0}
                  inputMode="text"
                  autoCapitalize="characters"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={CARD_CODE_LENGTH + 1}
                  placeholder="XXXX-XXXX"
                  className={cn(
                    "h-16 w-full rounded-2xl border-2 bg-paper px-4 text-center font-mono text-2xl font-bold tracking-[0.2em] uppercase outline-none transition-colors placeholder:text-steel focus:border-ink disabled:opacity-50",
                    error ? "border-ink/70 bg-mist" : code ? "border-ink" : "border-line",
                  )}
                />
              </m.div>
              <Turnstile action="card_code" onToken={setToken} resetKey={resetKey} className="mt-4" />
              <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
                {lockedFor > 0 ? `Too many wrong codes. Try again in ${Math.ceil(lockedFor / 60)} min.` : error}
              </p>
              <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy || lockedFor > 0 || code.length < CARD_CODE_LENGTH || !token}>
                {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Continue"}
              </Button>
              <p className="mt-4 text-center text-xs font-medium text-slate">Don&apos;t buy a card if its panel is already scratched.</p>
            </form>
          )}

          {step === "signup" && (
            <form onSubmit={submitSignup}>
              <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
                <UserRound className="size-5" />
              </span>
              <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Create your account</h1>
              <p className="mt-2 text-[0.9375rem] text-slate">The shop checks your details. Once approved, we email you a code to finish signing in.</p>
              <m.div animate={shake} className="mt-7 space-y-4">
                <Field label="Email" htmlFor={`${id}-e`}>
                  <Input id={`${id}-e`} type="email" inputMode="email" autoComplete="username" autoCapitalize="none" maxLength={120} value={form.email} onChange={set("email")} placeholder="you@yourshop.in" autoFocus />
                </Field>
                <Field label="Password" htmlFor={`${id}-p1`}>
                  <PasswordInput id={`${id}-p1`} value={form.password} onChange={(v) => (setForm((f) => ({ ...f, password: v })), setError(""))} autoComplete="new-password" meter />
                </Field>
                <Field label="Type the password again" htmlFor={`${id}-p2`}>
                  <PasswordInput id={`${id}-p2`} value={form.password2} onChange={(v) => (setForm((f) => ({ ...f, password2: v })), setError(""))} autoComplete="new-password" />
                </Field>
                <Field label="Your name" htmlFor={`${id}-n`}>
                  <Input id={`${id}-n`} autoComplete="name" maxLength={60} value={form.ownerName} onChange={set("ownerName")} />
                </Field>
                <Field label="Business or page name" htmlFor={`${id}-b`}>
                  <Input id={`${id}-b`} autoComplete="organization" maxLength={60} value={form.businessName} onChange={set("businessName")} />
                </Field>
                <Field label="Phone" htmlFor={`${id}-ph`} hint="Optional">
                  <Input id={`${id}-ph`} type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={form.phone} onChange={set("phone")} />
                </Field>
              </m.div>
              <Turnstile action="signup" onToken={setToken} resetKey={resetKey} className="mt-4" />
              <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
                {error}
              </p>
              <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy || !token}>
                {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Send for approval"}
              </Button>
              <p className="mt-4 text-center text-xs font-medium text-slate">Each card allows {SIGNUPS_PER_CARD} sign-up requests. Use your real details.</p>
            </form>
          )}

          {step === "sent" && (
            <div className="flex flex-col items-center py-2 text-center">
              <span className="relative grid size-16 place-items-center rounded-full bg-ink text-paper">
                <span className="absolute inset-0 animate-ripple rounded-full border-2 border-ink" />
                <Clock className="size-7" />
              </span>
              <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em]">Waiting for approval</h1>
              <p className="mt-2 text-[0.9375rem] text-slate">Your request has gone to the shop. You&apos;ll get an email when it&apos;s approved.</p>
              <ul className="mt-6 w-full space-y-2 text-left">
                {[
                  { icon: Check, text: "Account request sent", done: true },
                  { icon: MailCheck, text: "Shop approves, we email you a 6-digit code" },
                  { icon: KeyRound, text: "Sign in, enter the code, set up your page" },
                ].map((r) => (
                  <li key={r.text} className={cn("flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold", r.done ? "border-ink" : "border-line text-graphite")}>
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-full", r.done ? "bg-ink text-paper" : "bg-mist")}>
                      <r.icon className="size-3.5" strokeWidth={r.done ? 3 : 2} />
                    </span>
                    {r.text}
                  </li>
                ))}
              </ul>
              <ButtonLink href="/login" variant="secondary" size="lg" className="mt-6 w-full">
                Go to sign in <ArrowRight className="size-4" />
              </ButtonLink>
              <div className="mt-2 w-full">
                <WatchButton steps={customerGuide} from="c-waiting" label="See what happens next" variant="ghost" />
              </div>
            </div>
          )}
        </m.div>
      </AnimatePresence>
    </div>
  );
}
