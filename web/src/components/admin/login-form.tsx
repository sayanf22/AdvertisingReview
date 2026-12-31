"use client";

import { Eye, EyeOff, Fingerprint, LoaderCircle, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Turnstile } from "@/components/ui/turnstile";
import { isEmail } from "@/lib/accounts";
import { ownerSignIn } from "@/lib/auth";
import { OWNER_BASE } from "@/lib/brand";
import { signInWithPasskey } from "@/lib/passkey";

/**
 * Owner console sign-in: robot check + email and password (POST /api/auth/sign-in/email), or a
 * passkey instead. The server limits failures (5 per 15 minutes per network, 10 per hour per account).
 */
export function AdminLoginForm() {
  const id = useId();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);

  const enter = () => {
    router.replace(OWNER_BASE);
    router.refresh();
  };

  const submit = async (e: React.FormEvent) => {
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
    if ("ok" in r) {
      setPassword("");
      return enter();
    }
    setLoading(false);
    setError(r.error);
  };

  const passkey = async () => {
    setError("");
    setLoading(true);
    const r = await signInWithPasskey();
    if ("ok" in r) return enter();
    setLoading(false);
    setError(r.error);
  };

  return (
    <form onSubmit={submit} className="mt-10 space-y-5">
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
        {loading ? <LoaderCircle className="size-5 animate-spin" /> : "Sign in"}
      </Button>
      <Button type="button" variant="secondary" size="lg" className="w-full" onClick={passkey} disabled={loading}>
        <Fingerprint className="size-4" /> Use a passkey
      </Button>
      <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-slate">
        <Lock className="size-3.5" /> Email and password. A passkey works too.
      </p>
    </form>
  );
}