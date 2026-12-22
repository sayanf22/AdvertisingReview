"use client";

import { Check, KeyRound, Mail, Search, ShieldCheck, UserRound } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { useAccounts } from "@/lib/accounts";
import { formatDate } from "@/lib/admin-store";
import { approveClaim, needsDecision, rejectClaim, resendByOwner, SIGNUPS_PER_CARD, signupsUsed } from "@/lib/claims";
import { cn } from "@/lib/cn";
import { formatId } from "@/lib/codes";
import type { AccountStatus } from "@/lib/types";
import { PageHead } from "./admin-shell";

const tabs: { id: AccountStatus; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Active" },
  { id: "suspended", label: "Suspended" },
  { id: "rejected", label: "Rejected" },
];

/**
 * Sign-ups from cards and account control. There is no "create user": every account starts from
 * the card code on a sold card. Production: every action needs a fresh authenticator code (step-up)
 * and is written to the audit log.
 */
export function UsersManager() {
  const { accounts, setStatus } = useAccounts();
  const [tab, setTab] = useState<AccountStatus>("pending");
  const [q, setQ] = useState("");
  const [sent, setSent] = useState<{ email: string; code: string; again?: boolean } | null>(null);

  const approve = (email: string) => {
    const code = approveClaim(email);
    if (code) setSent({ email, code });
  };
  const resend = (email: string) => {
    const code = resendByOwner(email);
    if (code) setSent({ email, code, again: true });
  };

  const needle = q.trim().toLowerCase();
  const list = accounts.filter(
    (a) => a.status === tab && (!needle || a.email.includes(needle) || a.businessName.toLowerCase().includes(needle) || a.ownerName.toLowerCase().includes(needle)),
  );

  return (
    <>
      <PageHead title="Users" line="Approve sign-ups from cards. Accounts can only be created from a card." />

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
        <div className="relative min-w-0 flex-1 md:ml-auto md:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email, name or business" aria-label="Search users" className={cn(inputClass, "pl-11")} />
        </div>
      </div>

      <ul className="mt-4 space-y-3">
        <AnimatePresence initial={false}>
          {list.map((a) => {
            const card = a.claimQrId ?? a.qrId;
            return (
              <m.li key={a.email} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24 }} className="flex flex-col gap-4 rounded-3xl bg-paper p-5 md:flex-row md:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  <span className="grid size-12 shrink-0 place-items-center rounded-full bg-mist text-sm font-bold">
                    {a.businessName.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || <UserRound className="size-5" />}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[0.9375rem] font-bold">{a.businessName}</p>
                    <p className="truncate text-sm text-slate">
                      {a.ownerName} · {a.email}
                      {a.phone && ` · ${a.phone}`}
                    </p>
                    <p className="mt-1 text-xs font-medium text-slate">
                      {a.source === "request" ? "Signed up from a card" : "Demo account"} · {formatDate(a.createdAt)}
                      {card && <span className="font-mono"> · {formatId(card)}</span>}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {needsDecision(a) && a.claimQrId && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-2.5 py-1 text-xs font-semibold">
                          <ShieldCheck className="size-3.5" /> Card code checked · sign-up {signupsUsed(a.claimQrId)} of {SIGNUPS_PER_CARD} on this card
                        </span>
                      )}
                      {a.activation && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-2.5 py-1 text-xs font-semibold">
                          <KeyRound className="size-3.5" /> Approval code emailed, not entered yet
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {needsDecision(a) && (
                    <>
                      <Button size="sm" onClick={() => approve(a.email)} title="Approve and email a 6-digit approval code">
                        <Check className="size-4" strokeWidth={3} /> Approve
                      </Button>
                      <Button size="sm" variant="secondary" title="Delete this sign-up and put the card back on sale for its buyer" onClick={() => rejectClaim(a.email)}>
                        Reject
                      </Button>
                      <Button size="sm" variant="ghost" title="Reject as fraud and hold the card" onClick={() => rejectClaim(a.email, true)}>
                        Hold card
                      </Button>
                    </>
                  )}
                  {a.status === "approved" && (
                    <>
                      {a.activation && (
                        <Button size="sm" variant="secondary" onClick={() => resend(a.email)} title="Email a new approval code. The old one stops working.">
                          <Mail className="size-4" /> Resend code
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => setStatus(a.email, "suspended")}>
                        Suspend
                      </Button>
                    </>
                  )}
                  {a.status === "suspended" && (
                    <Button size="sm" variant="secondary" onClick={() => setStatus(a.email, "approved")}>
                      Reactivate
                    </Button>
                  )}
                </div>
              </m.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {list.length === 0 && <p className="rounded-3xl bg-paper py-14 text-center text-sm font-semibold text-slate">{tab === "pending" ? "No sign-ups waiting." : "Nobody here."}</p>}

      <AnimatePresence>{sent && <SentDialog sent={sent} onClose={() => setSent(null)} />}</AnimatePresence>
    </>
  );
}

function SentDialog({ sent, onClose }: { sent: { email: string; code: string; again?: boolean }; onClose: () => void }) {
  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] grid place-items-end bg-ink/50 backdrop-blur-sm sm:place-items-center sm:p-4" onClick={onClose}>
      <m.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 30, opacity: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sent-title"
        className="w-full rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <h2 id="sent-title" className="text-2xl font-extrabold tracking-tight">
          {sent.again ? "New code sent" : "Approved"}
        </h2>
        <div className="mt-5 flex items-center gap-3 rounded-2xl bg-mist p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-ink text-paper">
            <Mail className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{sent.email}</p>
            <p className="text-xs text-slate">6-digit approval code emailed. It works once and expires in 7 days.</p>
          </div>
        </div>
        <p className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-dashed border-steel px-4 py-3 text-xs font-medium text-graphite">
          Demo only: the emailed code
          <span className="font-mono text-sm font-bold tracking-[0.2em] text-ink">{sent.code}</span>
        </p>
        <p className="mt-3 text-xs text-slate">With the backend the code is never shown here, only sent by email.</p>
        <Button size="lg" className="mt-6 w-full" onClick={onClose}>
          Done
        </Button>
      </m.div>
    </m.div>
  );
}
