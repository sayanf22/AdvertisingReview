"use client";

import { Fingerprint, KeyRound, LoaderCircle, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { formatDate } from "@/lib/admin-store";
import { api, errorText } from "@/lib/api";
import { changePassword } from "@/lib/auth";
import { OWNER_BASE } from "@/lib/brand";
import { addPasskey, deletePasskey, listPasskeys } from "@/lib/passkey";
import { ownerMe, useLoad } from "@/lib/owner-api";
import { PageHead } from "./admin-shell";
import { isStepUpCancelled, useStepUp } from "./step-up";

/**
 * Console sign-in security (D23, plan section 6, console accounts D8): change the password (needs the
 * current one; other devices are signed out), passkeys for the console (adding one asks for the password
 * first) and "Sign out everywhere", which ends every session of this account including this one.
 */
export function SecurityPanel() {
  const id = useId();
  const router = useRouter();
  const withStepUp = useStepUp();
  const { data: me } = useLoad("owner-me", ownerMe);
  const { data: keys, error: keysError, reload } = useLoad("passkeys", listPasskeys);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pwMessage, setPwMessage] = useState("");

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setMessage("");
    try {
      await action();
      return true;
    } catch (err) {
      if (!isStepUpCancelled(err)) setMessage(errorText(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = name.trim() || "Passkey";
    if (await run("add", () => withStepUp(() => addPasskey(label)))) {
      setName("");
      setMessage("Passkey added. You can use it on the sign-in page.");
      reload();
    }
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMessage("");
    if (!current || !next) {
      setPwMessage("Enter your current password and a new one.");
      return;
    }
    if (next !== repeat) {
      setPwMessage("The new passwords don't match.");
      return;
    }
    setBusy("password");
    const r = await changePassword(current, next);
    setBusy(null);
    if ("error" in r) {
      setPwMessage(r.error);
      return;
    }
    setCurrent("");
    setNext("");
    setRepeat("");
    setPwMessage("Password changed. Other devices are signed out.");
  };

  const remove = async (keyId: string) => {
    if (await run(keyId, () => deletePasskey(keyId))) reload();
  };

  const signOutEverywhere = async () => {
    if (await run("all", () => api("/api/auth/revoke-sessions", { method: "POST", body: {} }))) {
      router.replace(`${OWNER_BASE}/login`);
      router.refresh();
    }
  };

  return (
    <>
      <PageHead title="Security" line="Password, passkeys and sessions." />

      {message && (
        <p className="mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="status">
          {message}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <section className="rounded-3xl bg-paper p-5 md:p-7 lg:col-span-2">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
              <KeyRound className="size-5" />
            </span>
            <div>
              <h2 className="text-base font-bold">Password</h2>
              <p className="text-sm text-slate">15 to 128 characters. Changing it signs out your other devices.</p>
            </div>
          </div>
          <form onSubmit={savePassword} className="mt-5 grid gap-3 md:grid-cols-3 md:items-end">
            <Field label="Current password" htmlFor={`${id}-current`}>
              <Input id={`${id}-current`} type="password" autoComplete="current-password" maxLength={128} value={current} onChange={(e) => setCurrent(e.target.value)} />
            </Field>
            <Field label="New password" htmlFor={`${id}-new`}>
              <Input id={`${id}-new`} type="password" autoComplete="new-password" maxLength={128} value={next} onChange={(e) => setNext(e.target.value)} />
            </Field>
            <Field label="Repeat new password" htmlFor={`${id}-repeat`}>
              <Input id={`${id}-repeat`} type="password" autoComplete="new-password" maxLength={128} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
            </Field>
            <Button type="submit" className="md:col-start-3" disabled={busy === "password"}>
              {busy === "password" ? <LoaderCircle className="size-4 animate-spin" /> : <KeyRound className="size-4" />} Change password
            </Button>
          </form>
          {pwMessage && (
            <p className="mt-3 text-sm font-semibold" role="status">
              {pwMessage}
            </p>
          )}
        </section>

        <section className="rounded-3xl bg-paper p-5 md:p-7">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
              <Fingerprint className="size-5" />
            </span>
            <div>
              <h2 className="text-base font-bold">Passkeys</h2>
              <p className="text-sm text-slate">Sign in with your phone&apos;s or laptop&apos;s screen lock instead of your password.</p>
            </div>
          </div>

          <ul className="mt-5 space-y-2">
            {(keys ?? []).map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 rounded-2xl bg-mist px-4 py-3">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{k.name || "Passkey"}</span>
                  <span className="block text-xs text-slate">Added {formatDate(k.createdAt)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void remove(k.id)}
                  disabled={busy === k.id}
                  aria-label={`Remove ${k.name || "passkey"}`}
                  className="grid size-9 shrink-0 place-items-center rounded-full text-graphite hover:bg-paper hover:text-ink"
                >
                  {busy === k.id ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                </button>
              </li>
            ))}
            {keys && keys.length === 0 && <li className="rounded-2xl bg-mist px-4 py-6 text-center text-sm font-semibold text-slate">No passkeys yet.</li>}
            {keysError && (
              <li className="text-sm font-semibold" role="alert">
                {keysError}
              </li>
            )}
          </ul>

          <form onSubmit={add} className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="Name" htmlFor={`${id}-name`} className="flex-1">
              <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. My phone" />
            </Field>
            <Button type="submit" disabled={busy === "add"}>
              {busy === "add" ? <LoaderCircle className="size-4 animate-spin" /> : <Fingerprint className="size-4" />} Add passkey
            </Button>
          </form>
          <p className="mt-3 text-xs text-slate">Adding a passkey asks for your password first.</p>
        </section>

        <section className="flex flex-col rounded-3xl bg-paper p-5 md:p-7">
          <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
            <ShieldCheck className="size-5" />
          </span>
          <h2 className="mt-5 text-base font-bold">Sessions</h2>
          <p className="mt-1 text-sm text-slate">You stay signed in on this device for 7 days. Approvals and exports still ask for your password.</p>
          {me && (
            <dl className="mt-4 space-y-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-slate">This session ends</dt>
                <dd className="font-semibold">{new Date(me.session.expiresAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate">Password check</dt>
                <dd className="font-semibold">{me.stepUp.fresh ? "Confirmed recently" : "Asked for sensitive actions"}</dd>
              </div>
            </dl>
          )}
          <Button variant="secondary" className="mt-6 w-full" onClick={() => void signOutEverywhere()} disabled={busy === "all"}>
            {busy === "all" ? <LoaderCircle className="size-4 animate-spin" /> : <LogOut className="size-4" />} Sign out everywhere
          </Button>
        </section>
      </div>
    </>
  );
}
