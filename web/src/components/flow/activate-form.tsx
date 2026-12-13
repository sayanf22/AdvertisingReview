"use client";

import { KeyRound, LoaderCircle, LockKeyhole } from "lucide-react";
import { AnimatePresence, m, useAnimationControls } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { findAccount, isEmail, normalizeEmail } from "@/lib/accounts";
import { checkSetupCode, completeActivation } from "@/lib/claims";
import { cn } from "@/lib/cn";
import { formatSetup, normalizeCode, SETUP_LENGTH } from "@/lib/codes";
import { passwordProblem } from "@/lib/password";
import { startUserSession } from "@/lib/session";

/**
 * After approval: enter the emailed setup code, then create a password. The code is used up only
 * when the password is saved. Production: POST /api/claim/activate/check (returns a 15-minute
 * HttpOnly ticket), then POST /api/claim/activate (ticket + password, one transaction).
 */
export function ActivateForm({ email: fixedEmail, onDone }: { email?: string; onDone: (email: string) => void }) {
  const id = useId();
  const [step, setStep] = useState<"code" | "password">("code");
  const [email, setEmail] = useState(fixedEmail ?? "");
  const [code, setCode] = useState("");
  const [who, setWho] = useState<{ name: string; business: string }>({ name: "", business: "" });
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [dead, setDead] = useState(false);
  const [busy, setBusy] = useState(false);
  const shake = useAnimationControls();

  // DEMO ONLY: stands in for the approval email so the flow can be tried. Never exists in production.
  const demo = isEmail(email) ? findAccount(normalizeEmail(email))?.activation?.code : undefined;

  const fail = (msg: string, isDead?: boolean) => {
    setError(msg);
    setDead(!!isDead);
    shake.start({ x: [0, -10, 10, -6, 6, 0], transition: { duration: 0.45 } });
  };

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEmail(email)) return setError("Enter the email you used for the request.");
    if (code.length < SETUP_LENGTH) return setError("The setup code has 8 characters.");
    setBusy(true);
    window.setTimeout(() => {
      setBusy(false);
      const r = checkSetupCode(email, code);
      if ("ok" in r) {
        setWho({ name: r.name, business: r.business });
        setError("");
        setStep("password");
        return;
      }
      setCode("");
      fail(r.error, r.dead);
    }, 500);
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(pw, { email, ...who });
    if (problem) return fail(problem);
    if (pw !== pw2) return fail("The two passwords don't match.");
    setBusy(true);
    const r = await completeActivation(email, code, pw);
    setBusy(false);
    if ("ok" in r) {
      startUserSession(r.email, r.version);
      onDone(r.email);
      return;
    }
    // The code may have expired or been replaced while the page was open.
    if (/setup code|expired|tries/i.test(r.error)) setStep("code");
    fail(r.error);
  };

  return (
    <AnimatePresence mode="wait" initial={false}>
      {step === "code" ? (
        <m.form key="code" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} onSubmit={submitCode}>
          <span className="grid size-12 place-items-center rounded-full bg-mist">
            <KeyRound className="size-5" />
          </span>
          <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Enter your setup code</h1>
          <p className="mt-2 text-[0.9375rem] text-slate">We emailed it when the shop approved your request. It works once and expires in 7 days.</p>

          <div className="mt-7 space-y-4">
            {!fixedEmail && (
              <Field label="Email" htmlFor={`${id}-e`}>
                <Input id={`${id}-e`} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourshop.in" />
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
            {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Continue"}
          </Button>
          {demo && !dead && (
            <div className="mt-6 flex items-center justify-between gap-3 rounded-2xl bg-mist px-4 py-3">
              <span className="text-xs font-medium text-graphite">Demo: code from the approval email</span>
              <button type="button" onClick={() => setCode(demo)} className="font-mono text-sm font-bold tracking-[0.15em] hover:underline">
                {formatSetup(demo)}
              </button>
            </div>
          )}
        </m.form>
      ) : (
        <m.form key="pw" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} onSubmit={submitPassword}>
          {/* Hidden username lets password managers save the right email with the new password. */}
          <input type="email" name="username" autoComplete="username" value={normalizeEmail(email)} readOnly hidden />
          <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
            <LockKeyhole className="size-5" />
          </span>
          <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Create your password</h1>
          <p className="mt-2 text-[0.9375rem] text-slate">
            You&apos;ll sign in with <span className="font-semibold text-ink">{normalizeEmail(email)}</span> and this password.
          </p>
          <m.div animate={shake} className="mt-7 space-y-4">
            <Field label="New password" htmlFor={`${id}-p1`}>
              <PasswordInput id={`${id}-p1`} value={pw} onChange={(v) => (setPw(v), setError(""))} autoComplete="new-password" meter autoFocus />
            </Field>
            <Field label="Type it again" htmlFor={`${id}-p2`}>
              <PasswordInput id={`${id}-p2`} value={pw2} onChange={(v) => (setPw2(v), setError(""))} autoComplete="new-password" />
            </Field>
          </m.div>
          <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
            {error}
          </p>
          <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy}>
            {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Save password and continue"}
          </Button>
          <p className="mt-4 text-center text-xs font-medium text-slate">Tip: three or four unrelated words, like &ldquo;mango lamp river bus&rdquo;.</p>
        </m.form>
      )}
    </AnimatePresence>
  );
}
