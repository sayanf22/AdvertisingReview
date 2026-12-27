"use client";

import { ArrowRight, Check, KeyRound, LoaderCircle, Mail, MailWarning, Phone, Search, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { useAccounts } from "@/lib/accounts";
import { formatDate } from "@/lib/admin-store";
import { errorText } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId } from "@/lib/codes";
import { phoneHref } from "@/lib/link-href";
import { approveClaim, cancelApproval, holdClaim, rejectClaim, resendByOwner, useDebounced, type OwnerUserRow } from "@/lib/owner-api";
import type { AccountStatus } from "@/lib/types";
import { PageHead } from "./admin-shell";
import { isStepUpCancelled, useStepUp } from "./step-up";

const tabs: { id: AccountStatus; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Active" },
  { id: "suspended", label: "Deactivated" },
  { id: "rejected", label: "Rejected" },
];

/** Date and time in India, for the moment a request was sent. */
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

/**
 * Sign-ups from cards and account control (GET /api/owner/users). There is no "create user": every
 * account starts from a sign-up request sent from a card in stock. Cards have no card code, so the
 * owner's check of the name, phone number and email (for example by calling the number) is the gate.
 * Approve, resend and cancel approval need a fresh authenticator code (step-up); the approval code
 * goes only into the email, never to this screen. Every action is written to the audit log on the server.
 */
/** `initial` opens a tab with a search already typed (a link with ?tab=&q=). Details opens one shop. */
export function UsersManager({ initial }: { initial?: { tab?: AccountStatus; q?: string } } = {}) {
  const withStepUp = useStepUp();
  const [tab, setTab] = useState<AccountStatus>(initial?.tab ?? "pending");
  const [q, setQ] = useState(initial?.q ?? "");
  const needle = useDebounced(q);
  const { accounts, counts, setStatus, reload } = useAccounts({ status: tab, q: needle });
  const [sent, setSent] = useState<{ email: string; again?: boolean } | null>(null);
  const [cancelling, setCancelling] = useState<OwnerUserRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const act = async (userId: string, action: () => Promise<unknown>, after?: () => void) => {
    setBusy(userId);
    setError("");
    try {
      await withStepUp(action);
      after?.();
      reload();
    } catch (err) {
      if (!isStepUpCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const approve = (a: OwnerUserRow) => act(a.id, () => approveClaim(a.id), () => setSent({ email: a.email }));
  const resend = (a: OwnerUserRow) => act(a.id, () => resendByOwner(a.id), () => setSent({ email: a.email, again: true }));
  const cancel = (a: OwnerUserRow) => {
    setCancelling(null);
    void act(a.id, () => cancelApproval(a.id));
  };

  return (
    <>
      <PageHead title="Users" line="Manage accounts: approve new sign-ups from cards, and deactivate or activate shops." />

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="no-scrollbar flex gap-2 overflow-x-auto">
          {tabs.map((t) => (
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
              <span className={cn("text-xs tabular-nums", tab === t.id ? "text-white/70" : "text-slate")}>{counts[t.id]}</span>
            </button>
          ))}
        </div>
        <div className="relative min-w-0 flex-1 md:ml-auto md:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email, phone or name" aria-label="Search users" className={cn(inputClass, "pl-11")} />
        </div>
      </div>

      {error && (
        <p className="mt-4 rounded-2xl bg-paper px-4 py-3 text-sm font-semibold" role="alert">
          {error}
        </p>
      )}

      <ul className="mt-4 space-y-3">
        <AnimatePresence initial={false}>
          {accounts.map((a) => {
            const business = a.displayName;
            const pending = a.status === "pending";
            const working = busy === a.id;
            return (
              <m.li key={a.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24 }} className="flex flex-col gap-4 rounded-3xl bg-paper p-5 md:flex-row md:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-4">
                  <span className="grid size-12 shrink-0 place-items-center rounded-full bg-mist text-sm font-bold">
                    {business.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || <UserRound className="size-5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[0.9375rem] font-bold">{business}</p>
                    <p className="text-sm break-all text-graphite">{a.email}</p>
                    {pending ? (
                      <ReviewDetails account={a} />
                    ) : (
                      <>
                        <p className="truncate text-sm text-slate">
                          {a.name}
                          {a.phone && ` · ${a.phone}`}
                        </p>
                        <p className="mt-1 text-xs font-medium text-slate">
                          Signed up from a card · {formatDate(a.createdAt)}
                          {a.card && <span className="font-mono"> · {formatId(a.card.publicId)}</span>}
                        </p>
                      </>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {a.erasedAt && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-xs font-semibold text-paper" title="The shop asked to be deleted and you erased it. Its cards are retired.">
                          <Trash2 className="size-3.5" /> Erased
                        </span>
                      )}
                      {a.deletion && !a.erasedAt && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink px-2.5 py-1 text-xs font-semibold" title="Open Details to erase the account and its data">
                          <Trash2 className="size-3.5" /> Deletion requested
                        </span>
                      )}
                      {a.awaitingCode && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-2.5 py-1 text-xs font-semibold">
                          <KeyRound className="size-3.5" /> Approval code emailed, not entered yet
                        </span>
                      )}
                      {a.emailProblem && (
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-xs font-semibold text-paper"
                          title="Emails to this address are no longer sent. If the address was mistyped, cancel the approval so the buyer can sign up again."
                        >
                          <MailWarning className="size-3.5" /> {a.emailProblem === "complaint" ? "Email marked as spam" : "Email bounced"}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {working && <LoaderCircle className="size-5 animate-spin self-center text-slate" aria-label="Working" />}
                  {pending && (
                    <>
                      <Button size="sm" disabled={working} onClick={() => void approve(a)} title="Approve after checking the person, and email a 6-digit approval code">
                        <Check className="size-4" strokeWidth={3} /> Approve
                      </Button>
                      <Button size="sm" variant="secondary" disabled={working} title="Delete this request and put the card back in stock" onClick={() => void act(a.id, () => rejectClaim(a.id))}>
                        Reject
                      </Button>
                      <Button size="sm" variant="ghost" disabled={working} title="Reject as fraud and hold the card" onClick={() => void act(a.id, () => holdClaim(a.id))}>
                        Hold card
                      </Button>
                    </>
                  )}
                  {a.status === "approved" && (
                    <>
                      {a.awaitingCode && (
                        <Button size="sm" variant="secondary" disabled={working} onClick={() => void resend(a)} title="Email a new approval code. The old one stops working.">
                          <Mail className="size-4" /> Resend code
                        </Button>
                      )}
                      {!a.activatedAt && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={working}
                          onClick={() => setCancelling(a)}
                          title="Delete this account (wrong email, or password forgotten before the first sign-in) and put the card back in stock"
                        >
                          Cancel approval
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" disabled={working} onClick={() => void act(a.id, () => setStatus(a.id, "suspended"))}>
                        Deactivate
                      </Button>
                    </>
                  )}
                  {a.status === "suspended" && (
                    <Button size="sm" variant="secondary" disabled={working} onClick={() => void act(a.id, () => setStatus(a.id, "approved"))}>
                      Activate
                    </Button>
                  )}
                  <ButtonLink size="sm" variant="ghost" href={`${OWNER_BASE}/users/${a.id}`} title="Account, cards, traffic and history of this shop">
                    Details <ArrowRight className="size-4" />
                  </ButtonLink>
                </div>
              </m.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {accounts.length === 0 && <p className="rounded-3xl bg-paper py-14 text-center text-sm font-semibold text-slate">{tab === "pending" ? "No sign-ups waiting." : "Nobody here."}</p>}

      <AnimatePresence>{sent && <SentDialog sent={sent} onClose={() => setSent(null)} />}</AnimatePresence>
      <AnimatePresence>{cancelling && <CancelDialog account={cancelling} onConfirm={() => cancel(cancelling)} onClose={() => setCancelling(null)} />}</AnimatePresence>
    </>
  );
}

/**
 * What the owner checks before approving a request: who sent it (name, mobile number, email), for which
 * card, when and from what device. Anyone holding a card in stock can send a request, so call the
 * number before approving.
 */
function ReviewDetails({ account: a }: { account: OwnerUserRow }) {
  const rows: [string, React.ReactNode][] = [
    ["Name", a.name],
    [
      "Mobile",
      a.phone ? (
        <a href={phoneHref(a.phone)} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
          <Phone className="size-3.5 shrink-0" /> {a.phone}
        </a>
      ) : (
        "Not given"
      ),
    ],
    ["Email", <span key="e" className="break-all">{a.email}</span>],
    ["Card", a.card ? <span key="c" className="font-mono">{formatId(a.card.publicId)} · {a.card.batch.code}</span> : "None"],
    ["Sent", a.signup ? when(a.signup.createdAt) : when(a.createdAt)],
    ["Device", a.signup?.device ?? "Unknown"],
    ["Requests", a.card ? `${a.card.signupsUsed} of ${a.card.signupLimit} on this card` : "–"],
  ];
  return (
    <div className="mt-3 rounded-2xl bg-mist p-3 md:p-4">
      <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-xs font-semibold text-slate sm:pt-0.5">{label}</dt>
            <dd className="min-w-0 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 flex items-start gap-1.5 text-xs font-semibold text-graphite">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> Anyone with a card in stock can send a request. Call the number to check it&apos;s really them before you approve.
      </p>
    </div>
  );
}

export function CancelDialog({ account, onConfirm, onClose }: { account: OwnerUserRow; onConfirm: () => void; onClose: () => void }) {
  const last = !!account.card && account.card.signupsUsed >= account.card.signupLimit;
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
        aria-labelledby="cancel-title"
        className="w-full rounded-t-[2rem] bg-paper p-6 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <h2 id="cancel-title" className="text-2xl font-extrabold tracking-tight">
          Cancel this approval?
        </h2>
        <p className="mt-3 truncate text-sm font-bold">{account.email}</p>
        <p className="mt-2 text-sm text-graphite">
          The account is deleted and the emailed code stops working. Use this when the email was mistyped or the password was forgotten before the first sign-in.
        </p>
        <p className="mt-2 text-sm text-graphite">
          {last
            ? "This was the card's last allowed sign-up, so the card goes On hold. Release it in Codes after checking with the buyer."
            : "The card goes back in stock, so they can scan it and sign up again with the right email."}
        </p>
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button onClick={onConfirm}>Cancel approval</Button>
        </div>
      </m.div>
    </m.div>
  );
}

export function SentDialog({ sent, onClose }: { sent: { email: string; again?: boolean }; onClose: () => void }) {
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
        <p className="mt-3 text-xs text-slate">The code is sent only by email. It isn&apos;t shown here.</p>
        <Button size="lg" className="mt-6 w-full" onClick={onClose}>
          Done
        </Button>
      </m.div>
    </m.div>
  );
}
