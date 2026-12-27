"use client";

import { Fingerprint, LoaderCircle, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { formatDate } from "@/lib/admin-store";
import { api, errorText } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { addPasskey, deletePasskey, listPasskeys } from "@/lib/passkey";
import { ownerMe, useLoad } from "@/lib/owner-api";
import { PageHead } from "./admin-shell";
import { isStepUpCancelled, useStepUp } from "./step-up";

/**
 * Owner sign-in security (D23, plan section 6): passkeys for the console (adding one needs a fresh
 * authenticator code) and "Sign out everywhere", which ends every owner session including this one.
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
      <PageHead title="Security" line="Passkeys and sessions for the owner console." />

      {message && (
        <p className="mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="status">
          {message}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <section className="rounded-3xl bg-paper p-5 md:p-7">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
              <Fingerprint className="size-5" />
            </span>
            <div>
              <h2 className="text-base font-bold">Passkeys</h2>
              <p className="text-sm text-slate">Sign in with your phone&apos;s or laptop&apos;s screen lock instead of password and code.</p>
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
          <p className="mt-3 text-xs text-slate">Adding a passkey asks for the code from your authenticator app first.</p>
        </section>

        <section className="flex flex-col rounded-3xl bg-paper p-5 md:p-7">
          <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
            <ShieldCheck className="size-5" />
          </span>
          <h2 className="mt-5 text-base font-bold">Sessions</h2>
          <p className="mt-1 text-sm text-slate">You stay signed in on this device for 7 days. Approvals, exports and print files still ask for your code.</p>
          {me && (
            <dl className="mt-4 space-y-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-slate">This session ends</dt>
                <dd className="font-semibold">{new Date(me.session.expiresAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate">Authenticator code</dt>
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
