"use client";

import { ArrowLeft, Eye, EyeOff, Fingerprint, LoaderCircle, Lock, ShieldCheck } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { CodeInput, useAttemptLimit } from "@/components/ui/code-input";
import { Field, Input } from "@/components/ui/field";
import { Turnstile } from "@/components/ui/turnstile";
import { isEmail } from "@/lib/accounts";
import { ownerSignIn, ownerVerifyBackupCode, ownerVerifyTotp } from "@/lib/auth";
import { OWNER_BASE } from "@/lib/brand";
import { signInWithPasskey } from "@/lib/passkey";

/**
 * Owner console sign-in: robot check + password (POST /api/auth/sign-in/email), then the 6-digit code
 * from the authenticator app (POST /api/auth/two-factor/verify-totp), or a passkey instead of both.
 * The server limits failures (5 per 15 minutes per network, 10 per hour per account) and never accepts
 * the same authenticator code twice.
 */
export function AdminLoginForm() {
  const id = useId();
  const router = useRouter();
  const [step, setStep] = useState<"password" | "totp">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);
  const [backupCode, setBackupCode] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [loading, setLoading] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const limit = useAttemptLimit(5, 60);

  const enter = () => {
    router.replace(OWNER_BASE);
    router.refresh();
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isEmail(email) || !password) {
      setError("Enter your email and password.");
      return;
    }
    if (!token) {
      setError("Please complete the robot check and try again.");
      return;
    }
    setLoading(true);
    const r = await ownerSignIn(email, password, token);
    setToken(null);
    setResetKey((k) => k + 1);
    setLoading(false);
    if ("ok" in r) {
      setPassword("");
      setStep("totp");
      return;
    }
    setError(r.error);
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (limit.lockedFor > 0 || code.length < 6 || loading) return;
    setLoading(true);
    const r = await ownerVerifyTotp(code);
    setLoading(false);
    if ("ok" in r) return enter();
    setCode("");
    setShake((s) => s + 1);
    if (r.restart) {
      setStep("password");
      setError(r.error);
      return;
    }
    if (r.locked) {
      setError(r.error);
      return;
    }
    const locked = limit.fail();
    setError(locked ? "Too many attempts. Locked for 60 seconds." : `Wrong code. ${limit.attemptsLeft - 1} tries left.`);
  };

  const submitBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (limit.lockedFor > 0 || !backupCode.trim() || loading) return;
    setLoading(true);
    setError("");
    const r = await ownerVerifyBackupCode(backupCode.trim());
    setLoading(false);
    if ("ok" in r) return enter();
    if (r.restart) {
      setStep("password");
      setError(r.error);
      return;
    }
    if (!r.locked) limit.fail();
    setError(r.error);
  };

  const passkey = async () => {
    setError("");
    setLoading(true);
    const r = await signInWithPasskey();
    setLoading(false);
    if ("ok" in r) return enter();
    setError(r.error);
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
              autoComplete="username webauthn"
              placeholder="owner@desintotap.in"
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
                autoComplete="current-password"
                placeholder="Your password"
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
          <p className="-mt-2 text-right">
            <Link href={`${OWNER_BASE}/forgot-password`} className="text-sm font-semibold text-graphite underline-offset-4 hover:text-ink hover:underline">
              Forgot password?
            </Link>
          </p>
          <Turnstile action="owner_sign_in" onToken={setToken} resetKey={resetKey} />
          {error && <p className="text-sm font-semibold" role="alert">{error}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={loading || !token}>
            {loading ? <LoaderCircle className="size-5 animate-spin" /> : "Continue"}
          </Button>
          <Button type="button" variant="secondary" size="lg" className="w-full" onClick={passkey} disabled={loading}>
            <Fingerprint className="size-4" /> Use a passkey
          </Button>
          <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-slate">
            <Lock className="size-3.5" /> Password, then the code from your authenticator app.
          </p>
        </m.form>
      ) : (
        <m.form
          key="totp"
          onSubmit={backup ? submitBackup : submitCode}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          className="mt-10 space-y-5"
        >
          <div className="flex items-center gap-3 rounded-2xl bg-mist p-4">
            <ShieldCheck className="size-5 shrink-0" />
            <p className="text-sm font-medium text-graphite">{backup ? "Enter one of your saved backup codes. Each works once." : "Enter the 6-digit code from your authenticator app."}</p>
          </div>
          {backup ? (
            <Field label="Backup code" htmlFor={`${id}-backup`}>
              <Input id={`${id}-backup`} value={backupCode} onChange={(e) => setBackupCode(e.target.value)} maxLength={20} autoComplete="off" spellCheck={false} placeholder="xxxxx-xxxxx" className="font-mono" autoFocus />
            </Field>
          ) : (
            <CodeInput value={code} onChange={setCode} error={!!error} shakeKey={shake} disabled={limit.lockedFor > 0} label="Authenticator code" autoFocus />
          )}
          <p className="h-5 text-sm font-semibold" role="alert">
            {limit.lockedFor > 0 ? `Locked. Try again in ${limit.lockedFor}s.` : error}
          </p>
          <Button type="submit" size="lg" className="w-full" disabled={loading || (backup ? !backupCode.trim() : code.length < 6) || limit.lockedFor > 0}>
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
            <button
              type="button"
              onClick={() => {
                setBackup((b) => !b);
                setError("");
              }}
              className="text-sm font-semibold underline underline-offset-4"
            >
              {backup ? "Use the app code" : "Use a backup code"}
            </button>
          </div>
        </m.form>
      )}
    </AnimatePresence>
  );
}
