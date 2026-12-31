"use client";

import { ArrowLeft, Check, LoaderCircle, LockKeyhole, MailCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Turnstile } from "@/components/ui/turnstile";
import { isEmail } from "@/lib/accounts";
import { requestPasswordReset, resetPassword, resetTokenValid } from "@/lib/auth";
import { OWNER_BASE } from "@/lib/brand";
import { passwordProblem } from "@/lib/password";

/** Where the screens lead: the customer screens, or the owner console's own sign-in and reset pages. */
const paths = (owner: boolean) => {
  const base = owner ? OWNER_BASE : "";
  return { signIn: `${base}/login`, forgot: `${base}/forgot-password`, reset: `${base}/reset-password` };
};

/**
 * Forgot password: always the same answer, whether or not the email has an account.
 * POST /api/auth/request-password-reset with the robot check; 3 per email per hour (silently), 10 per
 * network per hour. The email is queued without waiting, so the response time reveals nothing either.
 * `owner`: the owner console's version (same endpoint; the server picks the link by account).
 */
export function ForgotForm({ owner = false }: { owner?: boolean }) {
  const to = paths(owner);
  const id = useId();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEmail(email)) return setError("Enter a valid email address.");
    if (!token) return setError("Please complete the robot check and try again.");
    setBusy(true);
    const r = await requestPasswordReset(email, token);
    setToken(null);
    setResetKey((k) => k + 1);
    setBusy(false);
    if ("ok" in r) setSent(true);
    else setError(r.error);
  };

  if (sent) {
    return (
      <div className="flex flex-col items-center py-2 text-center">
        <span className="grid size-16 place-items-center rounded-full bg-ink text-paper">
          <MailCheck className="size-7" />
        </span>
        <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em]">Check your email</h1>
        <p className="mt-2 text-[0.9375rem] text-slate">If there&apos;s an account for this email, we sent a link to choose a new password. It works once and expires in 1 hour.</p>
        <ButtonLink href={to.signIn} variant="secondary" size="lg" className="mt-8 w-full">
          Back to sign in
        </ButtonLink>
      </div>
    );
  }

  return (
    <form onSubmit={submit}>
      <span className="grid size-12 place-items-center rounded-full bg-mist">
        <LockKeyhole className="size-5" />
      </span>
      <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Forgot password</h1>
      <p className="mt-2 text-[0.9375rem] text-slate">
        {owner
          ? "Enter your owner email. We'll send a link to choose a new password. Signing in still needs your authenticator code, a backup code or a passkey."
          : <>Enter your login email. We&apos;ll send a link to choose a new password.</>}
      </p>
      <Field label="Email" htmlFor={`${id}-e`} className="mt-8">
        <Input id={`${id}-e`} type="email" inputMode="email" autoComplete="username" autoCapitalize="none" autoFocus maxLength={120} value={email} onChange={(e) => (setEmail(e.target.value), setError(""))} placeholder="you@yourshop.in" />
      </Field>
      <Turnstile action="forgot_password" onToken={setToken} resetKey={resetKey} className="mt-4" />
      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy || !token}>
        {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Send reset link"}
      </Button>
      <Link href={to.signIn} className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink">
        <ArrowLeft className="size-4" /> Back to sign in
      </Link>
    </form>
  );
}

/**
 * Opened from the reset email. The token is read once and removed from the address bar. Resetting
 * never signs in: the owner then signs in with the new password and the second factor.
 */
export function ResetForm({ owner = false }: { owner?: boolean }) {
  const to = paths(owner);
  const id = useId();
  const [token, setToken] = useState<string | null>(null);
  const [valid, setValid] = useState<boolean | null>(null);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token") ?? "";
    window.history.replaceState(null, "", to.reset);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the token is only readable after mount
    setToken(t);
    void resetTokenValid(t).then(setValid);
  }, [to.reset]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(pw);
    if (problem) return setError(problem);
    if (pw !== pw2) return setError("The two passwords don't match.");
    setBusy(true);
    const r = await resetPassword(token ?? "", pw);
    setBusy(false);
    if ("ok" in r) return setDone(true);
    setError(r.error);
  };

  if (valid === null) return <LoaderCircle className="mx-auto size-6 animate-spin" aria-label="Checking link" />;

  if (done || !valid) {
    return (
      <div className="flex flex-col items-center py-2 text-center">
        <span className={done ? "grid size-16 place-items-center rounded-full bg-ink text-paper" : "grid size-16 place-items-center rounded-full bg-mist"}>
          {done ? <Check className="size-7" strokeWidth={3} /> : <LockKeyhole className="size-7" />}
        </span>
        <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em]">{done ? "Password changed" : "Link not valid"}</h1>
        <p className="mt-2 text-[0.9375rem] text-slate">
          {!done
            ? "This reset link has expired or was already used. Ask for a new one."
            : owner
              ? "Every device is signed out. Sign in with your new password, then your authenticator code, a backup code or a passkey."
              : "You're signed out on every other device. Sign in with your new password."}
        </p>
        <ButtonLink href={done ? to.signIn : to.forgot} size="lg" className="mt-8 w-full">
          {done ? "Sign in" : "Get a new link"}
        </ButtonLink>
      </div>
    );
  }

  return (
    <form onSubmit={submit}>
      <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
        <LockKeyhole className="size-5" />
      </span>
      <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Choose a new password</h1>
      <p className="mt-2 text-[0.9375rem] text-slate">After this, every other device is signed out.</p>
      <div className="mt-7 space-y-4">
        <Field label="New password" htmlFor={`${id}-p1`}>
          <PasswordInput id={`${id}-p1`} value={pw} onChange={(v) => (setPw(v), setError(""))} autoComplete="new-password" meter autoFocus />
        </Field>
        <Field label="Type it again" htmlFor={`${id}-p2`}>
          <PasswordInput id={`${id}-p2`} value={pw2} onChange={(v) => (setPw2(v), setError(""))} autoComplete="new-password" />
        </Field>
      </div>
      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy}>
        {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Save new password"}
      </Button>
    </form>
  );
}
