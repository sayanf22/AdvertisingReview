"use client";

import { ArrowLeft, ArrowUpRight, Check, KeyRound, LoaderCircle, Mail, MailWarning, Phone, Plus, Power, Replace, Trash2, TriangleAlert } from "lucide-react";
import { AnimatePresence } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { AnalyticsBody, RangePicker } from "@/components/dashboard/analytics-body";
import { Button, ButtonLink } from "@/components/ui/button";
import { Qr } from "@/components/ui/qr";
import { formatDate } from "@/lib/admin-store";
import type { RangeDays } from "@/lib/analytics";
import { errorText } from "@/lib/api";
import { OWNER_BASE } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { formatId, qrUrl } from "@/lib/codes";
import { phoneHref } from "@/lib/link-href";
import { cancelApproval, eraseUser, getUserAnalytics, getUserDetail, reactivateUser, resendByOwner, suspendUser, useLoad, type OwnerCodeRow, type UserDetail as Detail } from "@/lib/owner-api";
import { pageKinds } from "@/lib/templates";
import { PageHead } from "./admin-shell";
import { ReplaceDialog, Sheet, ToggleDialog } from "./card-dialogs";
import { MoreCardsDialog } from "./more-cards";
import { QrDownload } from "./qr-download";
import { StatusBadge } from "./status-badge";
import { isStepUpCancelled, useStepUp } from "./step-up";
import { CancelDialog, SentDialog } from "./users-manager";

/** Date and time in India. */
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

const RANGES: RangeDays[] = [7, 30, 90];

/** Audit actions in plain words (anything else shows its own name). */
const ACTIONS: Record<string, string> = {
  "claim.signup": "Sign-up request sent from the card",
  "user.approve": "Approved, approval code emailed",
  "approval_code.resend": "New approval code emailed",
  "card.activate": "Approval code entered, card set up",
  "user.sign_in": "Signed in",
  "profile.publish": "Page published",
  "user.suspend": "Account deactivated",
  "user.reactivate": "Account activated again",
  "user.cancel_approval": "Approval cancelled",
  "user.reject": "Sign-up rejected",
  "user.hold": "Sign-up held as suspected fraud",
  "card.hold": "Card put on hold",
  "card.deactivate": "Card put on hold",
  "card.release": "Card taken off hold",
  "card.replace": "Card replaced",
  "card.switch_off": "Card switched off",
  "card.switch_on": "Card switched on",
  "card.add_to_account": "Card from stock added",
  "card.reprint": "Card printed again",
  "card.issue_for_account": "New cards made for this shop",
  "account.deletion_request": "Asked for the account to be deleted",
  "user.erase": "Account and data erased",
};
const BY: Record<Detail["timeline"][number]["by"], string> = { owner: "You", shop: "The shop", system: "System" };

function accountState(a: Detail["account"]) {
  if (a.erasedAt) return "Erased";
  switch (a.status) {
    case "pending":
      return "Waiting for approval";
    case "approved":
      return a.activatedAt ? "Active" : "Approved, code not entered yet";
    case "suspended":
      return "Deactivated";
    default:
      return "Rejected";
  }
}

/**
 * One shop for the owner (GET /api/owner/users/{id}): who they are, every card with its own numbers
 * and actions, the page's state, the same traffic report the shop sees, sign-in activity (device and
 * time only, never an IP address) and the account's history. Account actions are the ones in Users.
 */
export function UserDetail({ id }: { id: string }) {
  const { data, error, reload } = useLoad(`user-detail:${id}`, () => getUserDetail(id));

  if (!data) {
    return (
      <>
        <BackLink />
        {error ? (
          <div className="rounded-3xl bg-paper p-6" role="alert">
            <p className="text-base font-bold">This shop isn&apos;t here.</p>
            <p className="mt-1 text-sm text-graphite">It may have been rejected or its approval cancelled. {error}</p>
          </div>
        ) : (
          <div className="grid animate-pulse gap-4">
            <span className="h-9 w-64 rounded-full bg-cloud" />
            <span className="h-40 rounded-3xl bg-paper" />
            <span className="h-40 rounded-3xl bg-paper" />
          </div>
        )}
      </>
    );
  }
  return <Loaded detail={data} reload={reload} />;
}

function BackLink() {
  return (
    <Link href={`${OWNER_BASE}/users`} className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold hover:underline">
      <ArrowLeft className="size-4" /> Users
    </Link>
  );
}

function Loaded({ detail, reload }: { detail: Detail; reload: () => void }) {
  const a = detail.account;
  const kind = detail.page?.kind ?? a.kind;
  const kindName = kind ? pageKinds.find((k) => k.id === kind)?.name : null;
  const rows: [string, React.ReactNode][] = [
    ["Status", accountState(a)],
    ["Email", <span key="e" className="break-all">{a.email}</span>],
    [
      "Mobile",
      a.phone ? (
        <a key="p" href={phoneHref(a.phone)} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
          <Phone className="size-3.5 shrink-0" /> {a.phone}
        </a>
      ) : (
        "Not given"
      ),
    ],
    ["Name", a.name],
    ["Business", a.businessName || "None"],
    ["Page type", kindName ?? "Not picked yet"],
    ["Signed up", formatDate(a.createdAt)],
    ["Approved", a.approvedAt ? formatDate(a.approvedAt) : "Not yet"],
    ["Set up", a.activatedAt ? formatDate(a.activatedAt) : "Not yet"],
  ];

  return (
    <>
      <BackLink />
      <PageHead title={a.displayName} line={a.email} />
      {a.erasedAt ? (
        <p role="status" className="mb-4 rounded-3xl bg-ink px-5 py-4 text-sm font-semibold text-paper">
          Erased on {formatDate(a.erasedAt)}. Its cards are retired for good and its page, photos, sign-up and sign-in details and counts are deleted.
        </p>
      ) : (
        a.deletion && <DeletionBanner account={a} reload={reload} />
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Account">
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-xs font-semibold text-slate sm:pt-0.5">{label}</dt>
                <dd className="min-w-0 font-medium break-words">{value}</dd>
              </div>
            ))}
          </dl>
          {(a.awaitingCode || a.emailProblem) && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {a.awaitingCode && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-2.5 py-1 text-xs font-semibold">
                  <KeyRound className="size-3.5" /> Approval code emailed, not entered yet
                </span>
              )}
              {a.emailProblem && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-1 text-xs font-semibold text-paper">
                  <MailWarning className="size-3.5" /> {a.emailProblem === "complaint" ? "Email marked as spam" : "Email bounced"}
                </span>
              )}
            </div>
          )}
          <AccountActions detail={detail} reload={reload} />
        </Section>

        <PageSection detail={detail} />
      </div>

      <Cards detail={detail} reload={reload} />
      <Traffic userId={a.id} vehicle={kind === "vehicle"} />

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <SignIns detail={detail} />
        <Timeline detail={detail} />
      </div>
    </>
  );
}

function Section({ title, line, children, className, actions }: { title: string; line?: string; children: React.ReactNode; className?: string; actions?: React.ReactNode }) {
  return (
    <section aria-label={title} className={cn("min-w-0 rounded-3xl bg-paper p-5 md:p-6", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold tracking-tight">{title}</h2>
          {line && <p className="mt-0.5 text-sm text-slate">{line}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/* ---------- account actions (the same calls as Users) ---------- */

function AccountActions({ detail, reload }: { detail: Detail; reload: () => void }) {
  const a = detail.account;
  const router = useRouter();
  const withStepUp = useStepUp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const act = async (action: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError("");
    try {
      await withStepUp(action);
      if (after) after();
      else reload();
    } catch (err) {
      if (!isStepUpCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const buttons: React.ReactNode[] = [];
  if (a.status === "pending") {
    buttons.push(
      <ButtonLink key="review" size="sm" href={`${OWNER_BASE}/users?tab=pending&q=${encodeURIComponent(a.email)}`}>
        Review the request
      </ButtonLink>,
    );
  }
  if (a.status === "approved" && a.awaitingCode) {
    buttons.push(
      <Button key="resend" size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => resendByOwner(a.id), () => setSent(true))} title="Email a new approval code. The old one stops working.">
        <Mail className="size-4" /> Resend code
      </Button>,
    );
  }
  if (a.status === "approved" && !a.activatedAt) {
    buttons.push(
      <Button key="cancel" size="sm" variant="ghost" disabled={busy} onClick={() => setCancelling(true)}>
        Cancel approval
      </Button>,
    );
  }
  if (a.status === "approved") {
    buttons.push(
      <Button key="off" size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => suspendUser(a.id))} title="Signs them out everywhere, and none of their cards opens the page">
        <Power className="size-4" /> Deactivate account
      </Button>,
    );
  }
  if (a.status === "suspended") {
    buttons.push(
      <Button key="on" size="sm" disabled={busy} onClick={() => void act(() => reactivateUser(a.id))}>
        <Power className="size-4" /> Activate account
      </Button>,
    );
  }
  if (buttons.length === 0) return null;

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-2">
        {buttons}
        {busy && <LoaderCircle className="size-5 animate-spin text-slate" aria-label="Working" />}
      </div>
      <p className="mt-2 min-h-5 text-sm font-semibold" role="alert">
        {error}
      </p>
      <AnimatePresence>{sent && <SentDialog sent={{ email: a.email, again: true }} onClose={() => setSent(false)} />}</AnimatePresence>
      <AnimatePresence>
        {cancelling && (
          <CancelDialog
            account={a}
            onClose={() => setCancelling(false)}
            onConfirm={() => {
              setCancelling(false);
              // The account is deleted, so there's nothing left to show here.
              void act(
                () => cancelApproval(a.id),
                () => router.push(`${OWNER_BASE}/users?tab=approved`),
              );
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------- deletion request ---------- */

/**
 * The shop asked for its account and data to be deleted (Account page of its dashboard). Erasing needs
 * the typed word ERASE and a fresh authenticator code; the server checks both and the open request.
 */
function DeletionBanner({ account: a, reload }: { account: Detail["account"]; reload: () => void }) {
  const id = useId();
  const withStepUp = useStepUp();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => (setOpen(false), setTyped(""), setError(""));

  const erase = async () => {
    setBusy(true);
    setError("");
    try {
      await withStepUp(() => eraseUser(a.id, typed.trim()));
      close();
      reload();
    } catch (err) {
      if (!isStepUpCancelled(err)) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-3xl border-2 border-ink bg-paper px-5 py-4">
      <Trash2 className="size-5 shrink-0" />
      <div className="min-w-[12rem] flex-1">
        <p className="text-sm font-bold">Deletion requested on {formatDate(a.deletion!.requestedAt)}</p>
        <p className="text-sm text-graphite">The shop asked for its account and data to be deleted.</p>
        {a.deletion!.reason && <p className="mt-1 text-sm break-words text-graphite">Their note: {a.deletion!.reason}</p>}
      </div>
      <Button size="sm" onClick={() => setOpen(true)}>
        Erase account and data
      </Button>
      <AnimatePresence>
        {open && (
          <Sheet key="erase" title="Erase this account and its data?" labelId={`${id}-erase`} onClose={close}>
            <p className="mt-3 text-sm font-bold break-all">{a.email}</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-graphite">
              <li>Every card of this shop is retired for good. Scans show that the card no longer opens a page.</li>
              <li>The page, photos, counts, sign-up details, password and sessions are deleted.</li>
              <li>The account stays in Users as &quot;Erased account&quot;, with no name, email or phone.</li>
              <li>We email the old address that it&apos;s done. This can&apos;t be undone.</li>
            </ul>
            <form
              className="mt-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim() === "ERASE" && !busy) void erase();
              }}
            >
              <label htmlFor={`${id}-confirm`} className="text-sm font-semibold">
                Type ERASE to confirm
              </label>
              <input
                id={`${id}-confirm`}
                value={typed}
                onChange={(e) => (setTyped(e.target.value), setError(""))}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="mt-2 h-12 w-full rounded-2xl border border-line bg-paper px-4 font-mono text-base font-semibold outline-none focus:border-ink"
              />
              <p className="mt-2 min-h-5 text-sm font-semibold" role="alert">
                {error}
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Button type="button" variant="secondary" onClick={close}>
                  Keep it
                </Button>
                <Button type="submit" disabled={busy || typed.trim() !== "ERASE"}>
                  {busy ? <LoaderCircle className="size-4 animate-spin" /> : "Erase account and data"}
                </Button>
              </div>
            </form>
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------- page ---------- */

function PageSection({ detail }: { detail: Detail }) {
  const p = detail.page;
  if (!p) {
    return (
      <Section title="Page">
        <p className="text-sm text-graphite">No page yet. It is made when you approve the sign-up.</p>
      </Section>
    );
  }
  const state = !p.publishedAt ? "Not published yet" : p.live ? "Live" : "Offline";
  return (
    <Section title="Page" line={`/p/${p.slug}`}>
      <div className="flex flex-wrap gap-1.5">
        <span className={cn("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold", state === "Live" ? "bg-ink text-paper" : "border border-line bg-mist")}>{state}</span>
        {p.hasUnpublishedChanges && <span className="inline-flex items-center rounded-full border border-line px-2.5 py-1 text-xs font-semibold">Has changes not published</span>}
      </div>
      {state === "Offline" && <p className="mt-3 text-sm text-graphite">The account is deactivated or none of its cards is on, so the page doesn&apos;t open.</p>}
      {state === "Not published yet" && <p className="mt-3 text-sm text-graphite">Their cards show &quot;Coming soon&quot; until they publish.</p>}
      {p.publishedAt && (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs font-semibold text-slate">Last published</dt>
              <dd className="mt-0.5 font-semibold">{formatDate(p.publishedAt)}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-slate">Times published</dt>
              <dd className="mt-0.5 font-semibold tabular-nums">{p.publishedVersion}</dd>
            </div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {p.health.length === 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-mist px-2.5 py-1 text-xs font-semibold">
                <Check className="size-3.5" strokeWidth={3} /> Looks good
              </span>
            ) : (
              p.health.map((issue) => (
                <span key={issue} className="inline-flex items-center gap-1.5 rounded-full border border-ink px-2.5 py-1 text-xs font-semibold">
                  <TriangleAlert className="size-3.5" /> {issue}
                </span>
              ))
            )}
          </div>
          <ButtonLink size="sm" className="mt-5" href={`/p/${p.slug}`} target="_blank" rel="noopener">
            Open page <ArrowUpRight className="size-4" />
          </ButtonLink>
        </>
      )}
    </Section>
  );
}

/* ---------- cards ---------- */

function Cards({ detail, reload }: { detail: Detail; reload: () => void }) {
  const a = detail.account;
  const [toggling, setToggling] = useState<OwnerCodeRow | null>(null);
  const [replacing, setReplacing] = useState<OwnerCodeRow | null>(null);
  const [more, setMore] = useState<OwnerCodeRow | null>(null);
  // The dialogs of Codes take a card row; these are the same cards, from this account.
  const row = (c: Detail["cards"][number]): OwnerCodeRow => ({
    publicId: c.publicId,
    status: c.status,
    batch: c.batch,
    createdAt: c.createdAt,
    signupsUsed: 0,
    account: { id: a.id, businessName: a.businessName, email: a.email },
    title: a.displayName,
    email: a.email,
    slug: detail.page?.slug ?? null,
    switchedOff: c.switchedOff,
    owner: { name: a.name },
    kind: detail.page?.kind ?? a.kind,
    stats: c.stats30,
  });
  const firstActive = detail.cards.find((c) => c.status === "active");
  const canAdd = a.status === "approved" && !!a.activatedAt && !!firstActive;
  const done = () => {
    setToggling(null);
    setReplacing(null);
    reload();
  };

  return (
    <Section
      title="Cards"
      line={detail.cards.length === 1 ? "1 card. Numbers are for the last 30 days." : `${detail.cards.length} cards. Numbers are for the last 30 days.`}
      className="mt-4"
      actions={
        canAdd && (
          <Button size="sm" variant="secondary" onClick={() => setMore(row(firstActive!))}>
            <Plus className="size-4" /> More cards for this shop
          </Button>
        )
      }
    >
      {detail.cards.length === 0 ? (
        <p className="text-sm text-graphite">No card.</p>
      ) : (
        <ul className="divide-y divide-line">
          {detail.cards.map((c) => (
            <li key={c.publicId} className="flex flex-wrap items-center gap-3 py-3">
              <Qr value={qrUrl(c.publicId)} className={cn("size-14 shrink-0", c.status !== "active" && "opacity-60")} />
              <div className="min-w-[10rem] flex-1">
                <p className="font-mono text-sm font-bold break-all">{formatId(c.publicId)}</p>
                <p className="text-xs text-slate">
                  {c.batch.code}
                  {c.soldAt && ` · since ${formatDate(c.soldAt)}`}
                </p>
                <p className="mt-0.5 text-xs font-semibold" title="Visitors are counted once per day">
                  {c.stats30.scans} {c.stats30.scans === 1 ? "scan" : "scans"} · {c.stats30.visitors} {c.stats30.visitors === 1 ? "visitor" : "visitors"}
                </p>
              </div>
              <StatusBadge status={c.status} switchedOff={c.switchedOff} />
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {c.status === "active" && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setToggling(row(c))}>
                      <Power className="size-4" /> Switch off
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setReplacing(row(c))} title="Damaged or lost card: a card from stock opens this page instead">
                      <Replace className="size-4" /> Replace
                    </Button>
                  </>
                )}
                {c.status === "suspended" && c.switchedOff && a.status === "approved" && (
                  <Button size="sm" onClick={() => setToggling(row(c))}>
                    <Power className="size-4" /> Switch on
                  </Button>
                )}
                <QrDownload id={c.publicId} title={a.displayName} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <AnimatePresence>
        {toggling && <ToggleDialog key={`toggle-${toggling.publicId}-${toggling.status}`} card={toggling} onClose={() => setToggling(null)} onDone={done} />}
        {replacing && <ReplaceDialog key={`replace-${replacing.publicId}`} code={replacing} onClose={() => setReplacing(null)} onDone={done} />}
        {more && <MoreCardsDialog key={`more-${more.publicId}`} card={more} onClose={() => setMore(null)} onChanged={reload} />}
      </AnimatePresence>
    </Section>
  );
}

/* ---------- traffic ---------- */

function Traffic({ userId, vehicle }: { userId: string; vehicle: boolean }) {
  const [days, setDays] = useState<RangeDays>(30);
  const { data, error, loading } = useLoad(`user-analytics:${userId}:${days}`, () => getUserAnalytics(userId, days));
  return (
    <section aria-label="Traffic" className="mt-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-extrabold tracking-tight">Traffic</h2>
          <p className="text-sm text-slate">The same numbers the shop sees on its dashboard.</p>
        </div>
        <RangePicker ranges={RANGES} days={days} onChange={setDays} />
      </div>
      <AnalyticsBody data={loading ? null : (data ?? null)} error={loading ? "" : (error ?? "")} vehicle={vehicle} />
    </section>
  );
}

/* ---------- sign-ins and history ---------- */

function SignIns({ detail }: { detail: Detail }) {
  const s = detail.signIns;
  return (
    <Section title="Sign-in activity" line={s.lastSignInAt ? `Last sign-in ${when(s.lastSignInAt)}` : "Never signed in."}>
      {s.sessions.length === 0 ? (
        <p className="text-sm text-graphite">Not signed in on any device now.</p>
      ) : (
        <ul className="divide-y divide-line">
          {s.sessions.map((x, i) => (
            <li key={`${x.createdAt}-${i}`} className="py-3 text-sm">
              <p className="font-semibold">{x.device}</p>
              <p className="text-xs text-graphite">
                Signed in {when(x.createdAt)} · last seen {when(x.lastSeenAt)} · ends {formatDate(x.expiresAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate">Devices are shown by browser and system only. IP addresses aren&apos;t shown.</p>
    </Section>
  );
}

function Timeline({ detail }: { detail: Detail }) {
  return (
    <Section title="Timeline" line="What happened to this account, its cards and its page, newest first.">
      {detail.timeline.length === 0 ? (
        <p className="text-sm text-graphite">Nothing yet.</p>
      ) : (
        <ol className="divide-y divide-line">
          {detail.timeline.map((t, i) => (
            <li key={`${t.at}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2.5 text-sm">
              <span className="min-w-0 font-semibold break-words">{ACTIONS[t.action] ?? t.action.replace(/[._]/g, " ")}</span>
              <span className="text-xs text-graphite">
                {BY[t.by]} · {when(t.at)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
