"use client";

import { KeyRound, LoaderCircle, LogOut, Repeat, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { formatDate } from "@/lib/admin-store";
import { api, errorText } from "@/lib/api";
import { changePassword, signOut } from "@/lib/auth";
import { pageKinds } from "@/lib/templates";
import { DashPage, useDashboard } from "./dashboard-shell";
import { KindIcon } from "./kind-icon";

export function AccountPanel() {
  const { email, account, refresh } = useDashboard();
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const kind = pageKinds.find((k) => k.id === account.kind);

  /** POST /api/me/reset-kind: the draft is cleared and onboarding starts again; the live page stays up. */
  const changeKind = async () => {
    setBusy(true);
    setError("");
    try {
      await api("/api/me/reset-kind", { method: "POST", body: { confirm: true } });
      await refresh();
      router.replace("/dashboard/start");
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const rows = [
    ["Name", account.ownerName],
    ["Business", account.businessName],
    ["Login email", email],
    ["QR", account.qrId ?? "Not linked"],
    ["Member since", formatDate(account.createdAt)],
  ];

  return (
    <DashPage title="Account" line="Your login and page details.">
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <section className="rounded-[2rem] bg-paper p-6 md:p-8">
          <dl className="divide-y divide-line">
            {rows.map(([k, v]) => (
              <div key={k} className="flex flex-col gap-1 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-sm font-semibold text-slate">{k}</dt>
                <dd className="truncate text-[0.9375rem] font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 rounded-2xl bg-mist px-4 py-3 text-sm text-graphite">To change your login email, ask the owner.</p>
        </section>

        <div className="grid gap-4">
          <section className="rounded-[2rem] bg-paper p-6 md:p-8">
            <p className="text-sm font-semibold text-slate">Page type</p>
            <p className="mt-2 inline-flex items-center gap-2.5 text-lg font-bold">
              {account.kind && <KindIcon kind={account.kind} className="size-5" />} {kind?.name}
            </p>
            {confirm ? (
              <div className="mt-5 rounded-2xl bg-mist p-4">
                <p className="text-sm font-semibold">Start again with a new type? Your current page draft is replaced.</p>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void changeKind()}>
                    {busy ? <LoaderCircle className="size-4 animate-spin" /> : "Yes, change"}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setConfirm(false)}>
                    Cancel
                  </Button>
                </div>
                {error && (
                  <p className="mt-2 text-sm font-semibold" role="alert">
                    {error}
                  </p>
                )}
              </div>
            ) : (
              <Button variant="secondary" size="sm" className="mt-5" onClick={() => setConfirm(true)}>
                <Repeat className="size-4" /> Change page type
              </Button>
            )}
          </section>

          <section className="flex flex-col rounded-[2rem] bg-paper p-6 md:p-8">
            <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
              <ShieldCheck className="size-5" />
            </span>
            <p className="mt-5 text-base font-bold">Sign-in</p>
            <p className="mt-1 text-sm text-slate">You sign in with your email and password. Changing it signs out your other devices.</p>
            <ChangePassword email={email} />
            <Button
              variant="secondary"
              className="mt-6 w-full"
              onClick={async () => {
                await signOut();
                router.replace("/login");
                router.refresh();
              }}
            >
              <LogOut className="size-4" /> Sign out
            </Button>
          </section>
        </div>
      </div>
    </DashPage>
  );
}

function ChangePassword({ email }: { email: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<{ ok?: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <>
        <Button variant="secondary" className="mt-5 w-full" onClick={() => (setOpen(true), setMsg(null))}>
          <KeyRound className="size-4" /> Change password
        </Button>
        {msg?.ok && (
          <p className="mt-3 text-sm font-semibold" role="status">
            {msg.text}
          </p>
        )}
      </>
    );
  }
  return (
    <form
      className="mt-5 space-y-4 rounded-2xl bg-mist p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await changePassword(cur, next);
        setBusy(false);
        if ("ok" in r) {
          setMsg({ ok: true, text: "Password changed. Other devices are signed out." });
          setCur("");
          setNext("");
          setOpen(false);
        } else setMsg({ text: r.error });
      }}
    >
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <Field label="Current password" htmlFor={`${id}-c`}>
        <PasswordInput id={`${id}-c`} value={cur} onChange={setCur} autoComplete="current-password" />
      </Field>
      <Field label="New password" htmlFor={`${id}-n`}>
        <PasswordInput id={`${id}-n`} value={next} onChange={setNext} autoComplete="new-password" meter />
      </Field>
      {msg && (
        <p className="text-sm font-semibold" role="alert">
          {msg.text}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !cur || !next}>
          {busy ? <LoaderCircle className="size-4 animate-spin" /> : "Save"}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
