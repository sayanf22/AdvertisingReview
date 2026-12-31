"use client";

import { Check, LoaderCircle, LockKeyhole, UserPlus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { api, errorText } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { passwordProblem } from "@/lib/password";

type Invite = { email: string; name: string; role: "superadmin" | "admin" };
const INVALID = "This invite link is invalid or has expired. Ask a superadmin for a new one.";

/**
 * Opened from a console invite email (console accounts D6). The token is read once and removed from the
 * address bar; the page sends no referrer. Setting the password doesn't sign in: the person then signs
 * in with their email and the new password. Every rule is checked again on the server.
 */
export function AcceptInviteForm() {
  const id = useId();
  const [token, setToken] = useState("");
  const [invite, setInvite] = useState<Invite | null>(null);
  const [invalid, setInvalid] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token") ?? "";
    window.history.replaceState(null, "", `${OWNER_BASE}/accept-invite`);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the token is only readable after mount
    setToken(t);
    if (!t) {
      setInvalid(INVALID);
      return;
    }
    api<Invite & { ok: true }>("/api/console/invite/check", { method: "POST", body: { token: t } })
      .then((r) => setInvite({ email: r.email, name: r.name, role: r.role }))
      .catch((err: unknown) => setInvalid(errorText(err, INVALID)));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    const problem = passwordProblem(pw, { email: invite.email, name: invite.name });
    if (problem) return setError(problem);
    if (pw !== pw2) return setError("The two passwords don't match.");
    setBusy(true);
    setError("");
    try {
      await api("/api/console/invite/accept", { method: "POST", body: { token, password: pw } });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!invite && !invalid) return <LoaderCircle className="mx-auto size-6 animate-spin" aria-label="Checking link" />;

  if (done || !invite) {
    return (
      <div className="flex flex-col items-center py-2 text-center">
        <span className={done ? "grid size-16 place-items-center rounded-full bg-ink text-paper" : "grid size-16 place-items-center rounded-full bg-mist"}>
          {done ? <Check className="size-7" strokeWidth={3} /> : <LockKeyhole className="size-7" />}
        </span>
        <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em]">{done ? "Password set" : "Link not valid"}</h1>
        <p className="mt-2 text-[0.9375rem] text-slate">{done ? "Done. Sign in with your email and new password." : invalid}</p>
        {done && (
          <ButtonLink href={`${OWNER_BASE}/login`} size="lg" className="mt-8 w-full">
            Sign in
          </ButtonLink>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={submit}>
      <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
        <UserPlus className="size-5" />
      </span>
      <h1 className="mt-6 text-3xl leading-tight font-extrabold tracking-[-0.03em]">Set your password</h1>
      <p className="mt-2 text-[0.9375rem] text-slate">
        You were added as {invite.role === "superadmin" ? "a superadmin" : "an admin"} of the owner console. You&apos;ll sign in as{" "}
        <span className="font-semibold text-ink">{invite.email}</span>.
      </p>
      <div className="mt-7 space-y-4">
        <Field label="New password" htmlFor={`${id}-p1`}>
          <PasswordInput id={`${id}-p1`} value={pw} onChange={(v) => (setPw(v), setError(""))} autoComplete="new-password" meter autoFocus />
        </Field>
        <Field label="Repeat new password" htmlFor={`${id}-p2`}>
          <PasswordInput id={`${id}-p2`} value={pw2} onChange={(v) => (setPw2(v), setError(""))} autoComplete="new-password" />
        </Field>
      </div>
      <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      <Button type="submit" size="lg" className="mt-3 w-full" disabled={busy}>
        {busy ? <LoaderCircle className="size-5 animate-spin" /> : "Set password"}
      </Button>
    </form>
  );
}
