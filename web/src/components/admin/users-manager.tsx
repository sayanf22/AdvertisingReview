"use client";

import { Check, Mail, Plus, Search, UserRound, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, inputClass } from "@/components/ui/field";
import { codesFor, formatDate, setCodeState, useBatches } from "@/lib/admin-store";
import { formatId } from "@/lib/codes";
import { isEmail, normalizeEmail, today, useAccounts } from "@/lib/accounts";
import { cn } from "@/lib/cn";
import type { Account, AccountStatus } from "@/lib/types";
import { PageHead } from "./admin-shell";

const tabs: { id: AccountStatus; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Active" },
  { id: "suspended", label: "Suspended" },
  { id: "rejected", label: "Rejected" },
];

export function UsersManager() {
  const { accounts, setStatus, upsert } = useAccounts();
  const [tab, setTab] = useState<AccountStatus>("pending");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);

  const needle = q.trim().toLowerCase();
  const list = accounts.filter(
    (a) =>
      a.status === tab &&
      (!needle || a.email.includes(needle) || a.businessName.toLowerCase().includes(needle) || a.ownerName.toLowerCase().includes(needle)),
  );

  return (
    <>
      <PageHead title="Users" line="Create shopkeeper logins and approve new requests.">
        <Button onClick={() => setCreating(true)}>
          <Plus className="size-4" /> Create user
        </Button>
      </PageHead>

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="no-scrollbar flex gap-2 overflow-x-auto">
          {tabs.map((t) => {
            const n = accounts.filter((a) => a.status === t.id).length;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-pressed={tab === t.id}
                className={cn(
                  "inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                  tab === t.id ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-ink",
                )}
              >
                {t.label}
                <span className={cn("text-xs tabular-nums", tab === t.id ? "text-white/70" : "text-slate")}>{n}</span>
              </button>
            );
          })}
        </div>
        <div className="relative min-w-0 flex-1 md:max-w-sm md:ml-auto">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search email, name or business"
            aria-label="Search users"
            className={cn(inputClass, "pl-11")}
          />
        </div>
      </div>

      <ul className="mt-4 space-y-3">
        <AnimatePresence initial={false}>
          {list.map((a) => (
            <m.li
              key={a.email}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 24 }}
              className="flex flex-col gap-4 rounded-3xl bg-paper p-5 md:flex-row md:items-center"
            >
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <span className="grid size-12 shrink-0 place-items-center rounded-full bg-mist text-sm font-bold">
                  {a.businessName.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || <UserRound className="size-5" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[0.9375rem] font-bold">{a.businessName}</p>
                  <p className="truncate text-sm text-slate">
                    {a.ownerName} · {a.email}
                  </p>
                  <p className="mt-1 text-xs font-medium text-slate">
                    {a.source === "request" ? "Claimed a QR" : "Created by owner"} · {formatDate(a.createdAt)}
                    {a.qrId && <span className="font-mono"> · {formatId(a.qrId)}</span>}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                {a.status === "pending" && (
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        // Production: step-up 2FA, one transaction, audit log. The binding can never change after this.
                        setStatus(a.email, "approved");
                        if (a.qrId) setCodeState(a.qrId, "active", { accountEmail: a.email }, "claim_pending");
                      }}
                    >
                      <Check className="size-4" strokeWidth={3} /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Reject and put the QR back on sale (a new setup code is printed for the buyer)"
                      onClick={() => {
                        setStatus(a.email, "rejected");
                        if (a.qrId) setCodeState(a.qrId, "sold", {}, "claim_pending");
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Reject as fraud and hold the QR"
                      onClick={() => {
                        setStatus(a.email, "rejected");
                        if (a.qrId) setCodeState(a.qrId, "held", {}, "claim_pending");
                      }}
                    >
                      Hold QR
                    </Button>
                  </>
                )}
                {a.status === "approved" && (
                  <Button size="sm" variant="secondary" onClick={() => setStatus(a.email, "suspended")}>
                    Suspend
                  </Button>
                )}
                {(a.status === "suspended" || a.status === "rejected") && (
                  <Button size="sm" variant="secondary" onClick={() => setStatus(a.email, "approved")}>
                    {a.status === "rejected" ? "Approve" : "Reactivate"}
                  </Button>
                )}
              </div>
            </m.li>
          ))}
        </AnimatePresence>
      </ul>
      {list.length === 0 && (
        <p className="rounded-3xl bg-paper py-14 text-center text-sm font-semibold text-slate">
          {tab === "pending" ? "No requests waiting." : "Nobody here."}
        </p>
      )}

      <AnimatePresence>
        {creating && (
          <CreateUserDialog
            onClose={() => setCreating(false)}
            exists={(e) => accounts.some((a) => a.email === normalizeEmail(e))}
            onCreate={(acc) => {
              upsert(acc);
              if (acc.qrId) setCodeState(acc.qrId, "active", { accountEmail: acc.email }, "sold");
              setTab("approved");
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function CreateUserDialog({
  onClose,
  onCreate,
  exists,
}: {
  onClose: () => void;
  onCreate: (a: Account) => void;
  exists: (email: string) => boolean;
}) {
  const id = useId();
  const { batches, overrides } = useBatches();
  const free = codesFor(batches, overrides).filter((c) => c.status === "sold").slice(0, 40);
  const [form, setForm] = useState({ ownerName: "", businessName: "", email: "", qrId: "" });
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.ownerName.trim() || !form.businessName.trim()) return setError("Add the owner and business name.");
    if (!isEmail(form.email)) return setError("Enter a valid email.");
    if (exists(form.email)) return setError("This email already has an account.");
    const email = normalizeEmail(form.email);
    onCreate({
      email,
      ownerName: form.ownerName.trim(),
      businessName: form.businessName.trim(),
      qrId: form.qrId || undefined,
      status: "approved",
      source: "owner",
      createdAt: today(),
    });
    setDone(email);
  };

  return (
    <m.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[60] grid place-items-end bg-ink/50 backdrop-blur-sm sm:place-items-center sm:p-4"
      onClick={onClose}
    >
      <m.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 30, opacity: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        className="w-full rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="flex items-start justify-between">
          <h2 id={`${id}-t`} className="text-2xl font-extrabold tracking-tight">
            {done ? "User created" : "Create user"}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-mist">
            <X className="size-5" />
          </button>
        </div>

        {done ? (
          <div className="mt-6">
            <div className="flex items-center gap-3 rounded-2xl bg-mist p-4">
              <span className="grid size-10 place-items-center rounded-full bg-ink text-paper">
                <Mail className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">{done}</p>
                <p className="text-xs text-slate">Can sign in now with an email code.</p>
              </div>
            </div>
            <Button size="lg" className="mt-6 w-full" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Owner name" htmlFor={`${id}-o`}>
                <Input id={`${id}-o`} value={form.ownerName} onChange={set("ownerName")} placeholder="Full name" autoFocus />
              </Field>
              <Field label="Business" htmlFor={`${id}-b`}>
                <Input id={`${id}-b`} value={form.businessName} onChange={set("businessName")} placeholder="Shop name" />
              </Field>
            </div>
            <Field label="Login email" htmlFor={`${id}-e`}>
              <Input id={`${id}-e`} type="email" value={form.email} onChange={set("email")} placeholder="shop@example.com" />
            </Field>
            <Field label="Assign a QR" htmlFor={`${id}-q`} hint="Optional">
              <select id={`${id}-q`} value={form.qrId} onChange={set("qrId")} className={cn(inputClass, "cursor-pointer")}>
                <option value="">They will scan a sold QR</option>
                {free.map((c) => (
                  <option key={c.id} value={c.id}>
                    {formatId(c.id)} · {c.batchId}
                  </option>
                ))}
              </select>
            </Field>
            {error && (
              <p className="text-sm font-semibold" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" className="w-full">
              Create user
            </Button>
          </form>
        )}
      </m.div>
    </m.div>
  );
}
