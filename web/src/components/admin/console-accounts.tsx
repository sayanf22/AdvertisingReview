"use client";

import { LoaderCircle, MailPlus, ShieldCheck, UserCog, UserPlus, X } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { CodeInput } from "@/components/ui/code-input";
import { Field, Input } from "@/components/ui/field";
import { formatDate } from "@/lib/admin-store";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  cancelInvite,
  confirmSuperadmin,
  disableAccount,
  enableAccount,
  inviteAdmin,
  listConsoleAccounts,
  removeAccount,
  resendInvite,
  startSuperadmin,
  useLoad,
  type ConsoleAccountRow,
  type SuperadminIntent,
} from "@/lib/owner-api";
import { PageHead } from "./admin-shell";
import { isStepUpCancelled, useStepUp } from "./step-up";

/**
 * Accounts (superadmin only; console accounts D5-D7): who can use the owner console. Admins are added by
 * an emailed set-password link; account changes ask for the password first (step-up). Adding or
 * promoting a superadmin, and disabling, removing or demoting another superadmin, ask for a code
 * emailed to you instead. The limits (2 admins, 2 superadmins,
 * always one superadmin) are enforced by the server and the database; this screen shows their answers.
 */
export function ConsoleAccounts() {
  const id = useId();
  const withStepUp = useStepUp();
  const { data, error, reload } = useLoad("console-accounts", listConsoleAccounts);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [superName, setSuperName] = useState("");
  const [superEmail, setSuperEmail] = useState("");
  const [otp, setOtp] = useState<{ intent: SuperadminIntent; what: string } | null>(null);

  const run = async (key: string, action: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setMessage("");
    try {
      await action();
      setMessage(done);
      reload();
      return true;
    } catch (err) {
      if (!isStepUpCancelled(err)) setMessage(errorText(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const addAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run("add-admin", () => withStepUp(() => inviteAdmin(adminName.trim(), adminEmail.trim())), "Invite sent. The link works for 24 hours.")) {
      setAdminName("");
      setAdminEmail("");
    }
  };

  const askCode = async (intent: SuperadminIntent, what: string) => {
    setBusy("otp-start");
    setMessage("");
    try {
      await startSuperadmin(intent);
      setOtp({ intent, what });
    } catch (err) {
      setMessage(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const addSuperadmin = (e: React.FormEvent) => {
    e.preventDefault();
    void askCode({ kind: "invite", name: superName.trim(), email: superEmail.trim() }, "add this superadmin");
  };

  const codeConfirmed = (action: SuperadminIntent["kind"]) => {
    setOtp(null);
    if (action === "invite") {
      setSuperName("");
      setSuperEmail("");
    }
    setMessage(CODE_DONE[action]);
    reload();
  };

  const seats = data?.seats;
  return (
    <>
      <PageHead
        title="Accounts"
        line={seats ? `Admins: ${seats.admins.used} of ${seats.admins.max} · Superadmins: ${seats.superadmins.used} of ${seats.superadmins.max}` : "Who can use the owner console."}
      />
      {message && (
        <p className="mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="mb-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {error}
        </p>
      )}

      <section className="rounded-3xl bg-paper p-5 md:p-7">
        <ul className="divide-y divide-line">
          {(data?.accounts ?? []).map((a) => (
            <AccountItem
              key={a.id}
              account={a}
              busy={busy}
              removing={removing === a.id}
              onAction={(key, action, done) => void run(`${key}:${a.id}`, () => withStepUp(action), done)}
              onRemove={() => setRemoving(a.id)}
              onKeep={() => setRemoving(null)}
              onConfirmRemove={() => {
                setRemoving(null);
                if (a.role === "superadmin") void askCode({ kind: "remove", userId: a.id }, `remove ${a.name}`);
                else void run(`remove:${a.id}`, () => withStepUp(() => removeAccount(a.id)), CODE_DONE.remove);
              }}
              onCode={(kind) => void askCode({ kind, userId: a.id }, CODE_WHAT[kind](a.name))}
            />
          ))}
          {data && data.accounts.length === 0 && <li className="py-6 text-center text-sm font-semibold text-slate">No accounts yet.</li>}
          {!data && !error && (
            <li className="py-6 text-center">
              <LoaderCircle className="mx-auto size-5 animate-spin" aria-label="Loading" />
            </li>
          )}
        </ul>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section className="rounded-3xl bg-paper p-5 md:p-7">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
              <UserPlus className="size-5" />
            </span>
            <div>
              <h2 className="text-base font-bold">Add admin</h2>
              <p className="text-sm text-slate">Admins use the console every day. They can&apos;t manage accounts or read the audit log.</p>
            </div>
          </div>
          <form onSubmit={addAdmin} className="mt-5 grid gap-3">
            <Field label="Name" htmlFor={`${id}-an`}>
              <Input id={`${id}-an`} value={adminName} onChange={(e) => setAdminName(e.target.value)} maxLength={120} required />
            </Field>
            <Field label="Email" htmlFor={`${id}-ae`}>
              <Input id={`${id}-ae`} type="email" inputMode="email" autoCapitalize="none" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} maxLength={254} required />
            </Field>
            <Button type="submit" disabled={busy === "add-admin"}>
              {busy === "add-admin" ? <LoaderCircle className="size-4 animate-spin" /> : <MailPlus className="size-4" />} Send invite
            </Button>
          </form>
        </section>
        <section className="rounded-3xl bg-paper p-5 md:p-7">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-full bg-ink text-paper">
              <ShieldCheck className="size-5" />
            </span>
            <div>
              <h2 className="text-base font-bold">Add superadmin</h2>
              <p className="text-sm text-slate">Superadmins can do everything. We email you a code to confirm.</p>
            </div>
          </div>
          <form onSubmit={addSuperadmin} className="mt-5 grid gap-3">
            <Field label="Name" htmlFor={`${id}-sn`}>
              <Input id={`${id}-sn`} value={superName} onChange={(e) => setSuperName(e.target.value)} maxLength={120} required />
            </Field>
            <Field label="Email" htmlFor={`${id}-se`}>
              <Input id={`${id}-se`} type="email" inputMode="email" autoCapitalize="none" value={superEmail} onChange={(e) => setSuperEmail(e.target.value)} maxLength={254} required />
            </Field>
            <Button type="submit" disabled={busy === "otp-start"}>
              {busy === "otp-start" ? <LoaderCircle className="size-4 animate-spin" /> : <MailPlus className="size-4" />} Email me a code
            </Button>
          </form>
        </section>
      </div>

      {otp && <OtpDialog intent={otp.intent} what={otp.what} onDone={codeConfirmed} onCancel={() => setOtp(null)} />}
    </>
  );
}

const STATE_LABEL: Record<ConsoleAccountRow["state"], string> = { active: "Active", invited: "Invited", disabled: "Disabled" };

type TargetedKind = "promote" | "disable" | "remove" | "demote";

/** "To … , enter the 6-digit code" in the code dialog. */
const CODE_WHAT: Record<TargetedKind, (name: string) => string> = {
  promote: (name) => `make ${name} a superadmin`,
  disable: (name) => `disable ${name}`,
  remove: (name) => `remove ${name}`,
  demote: (name) => `make ${name} an admin`,
};

const CODE_DONE: Record<SuperadminIntent["kind"], string> = {
  invite: "Invite sent. The new superadmin sets a password from the email.",
  promote: "Done. The account is now a superadmin.",
  disable: "Account disabled. Its sessions ended.",
  remove: "Account removed. Its sessions ended.",
  demote: "Done. The account is now an admin.",
};

function AccountItem({
  account: a,
  busy,
  removing,
  onAction,
  onRemove,
  onKeep,
  onConfirmRemove,
  onCode,
}: {
  account: ConsoleAccountRow;
  busy: string | null;
  removing: boolean;
  onAction: (key: string, action: () => Promise<unknown>, done: string) => void;
  onRemove: () => void;
  onKeep: () => void;
  onConfirmRemove: () => void;
  /** Another superadmin's Disable and Make admin, and an admin's Make superadmin, use the email code. */
  onCode: (kind: TargetedKind) => void;
}) {
  const working = busy?.endsWith(`:${a.id}`) ?? false;
  const action = (key: string, label: string, fn: () => Promise<unknown>, done: string) => (
    <Button size="sm" variant="secondary" disabled={working} onClick={() => onAction(key, fn, done)}>
      {label}
    </Button>
  );
  const coded = (kind: TargetedKind, label: string) => (
    <Button size="sm" variant="secondary" disabled={working || busy === "otp-start"} onClick={() => onCode(kind)}>
      {label}
    </Button>
  );
  const superadmin = a.role === "superadmin";
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between" data-account={a.email}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-bold">{a.name}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-[0.6875rem] font-bold", a.role === "superadmin" ? "bg-ink text-paper" : "bg-mist text-ink")}>
            {a.role === "superadmin" ? "Superadmin" : "Admin"}
          </span>
          <span className="rounded-full border border-line px-2 py-0.5 text-[0.6875rem] font-semibold">{STATE_LABEL[a.state]}</span>
          {a.you && <span className="text-xs font-semibold text-slate">You</span>}
        </p>
        <p className="truncate text-sm text-slate">{a.email}</p>
        {a.state === "invited" && a.inviteExpiresAt && <p className="text-xs text-slate">Invite link works until {formatDate(a.inviteExpiresAt)}</p>}
      </div>
      {!a.you && (
        <div className="flex flex-wrap gap-2">
          {removing ? (
            <>
              <span className="self-center text-sm font-semibold">Remove this account?</span>
              <Button size="sm" disabled={working} onClick={onConfirmRemove}>
                Remove
              </Button>
              <Button size="sm" variant="secondary" onClick={onKeep}>
                Keep
              </Button>
            </>
          ) : (
            <>
              {a.state === "invited" && action("resend", "Resend invite", () => resendInvite(a.id), "A new invite link was sent. The old one no longer works.")}
              {a.state === "invited" && action("cancel", "Cancel invite", () => cancelInvite(a.id), "Invite cancelled.")}
              {a.state === "active" && !superadmin && coded("promote", "Make superadmin")}
              {a.state === "active" && superadmin && coded("demote", "Make admin")}
              {a.state === "active" && superadmin && coded("disable", "Disable")}
              {a.state === "active" && !superadmin && action("disable", "Disable", () => disableAccount(a.id), CODE_DONE.disable)}
              {a.state === "disabled" && action("enable", "Enable", () => enableAccount(a.id), "Account enabled. It can sign in again.")}
              {a.state !== "invited" && (
                <Button size="sm" variant="ghost" disabled={working} onClick={onRemove}>
                  Remove
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

function OtpDialog({
  intent,
  what,
  onDone,
  onCancel,
}: {
  intent: SuperadminIntent;
  what: string;
  onDone: (action: SuperadminIntent["kind"]) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await confirmSuperadmin(code);
      onDone(r.action);
    } catch (err) {
      setCode("");
      setShake((s) => s + 1);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setError("");
    try {
      await startSuperadmin(intent);
      setCode("");
      setError("We sent a new code. The old one no longer works.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] grid place-items-end bg-ink/50 backdrop-blur-sm sm:place-items-center sm:p-4" onClick={onCancel}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="otp-title"
        className="w-full rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between gap-3">
          <span className="grid size-12 place-items-center rounded-full bg-ink text-paper">
            <UserCog className="size-6" />
          </span>
          <button type="button" onClick={onCancel} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
            <X className="size-5" />
          </button>
        </div>
        <h2 id="otp-title" className="mt-5 text-2xl font-extrabold tracking-tight">
          Enter the code we emailed you
        </h2>
        <p className="mt-2 text-sm text-graphite">To {what}, enter the 6-digit code sent to your email. It works for 10 minutes, on this device only.</p>
        <div className="mt-6">
          <CodeInput value={code} onChange={(v) => (setCode(v), setError(""))} label="Email code" shakeKey={shake} disabled={busy} autoFocus />
        </div>
        <p className="mt-3 min-h-5 text-sm font-semibold" role="alert">
          {error}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="secondary" onClick={() => void resend()} disabled={busy}>
            Send a new code
          </Button>
          <Button type="submit" disabled={busy || code.length !== 6}>
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : "Confirm"}
          </Button>
        </div>
      </form>
    </div>
  );
}
