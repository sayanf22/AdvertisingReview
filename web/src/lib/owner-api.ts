"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Analytics, RangeDays } from "./analytics";
import { api, ApiError, download } from "./api";
import { OWNER_BASE } from "./brand";
import type { PageIssue } from "./page-health";
import type { AccountStatus, CodeStatus, LinkKind, ProfileKind } from "./types";

/**
 * Owner console calls (/api/owner/*). Every endpoint checks the owner session on the
 * server, answers 404 to anyone else, and asks for a fresh password check (403 step_up_required)
 * before sensitive actions; wrap those in `withStepUp` from components/admin/step-up.tsx.
 * Approval codes are never in any answer. Cards have no card code (FEAT-0).
 */

export type BatchRef = { id: string; code: string; name: string };
/** `ready`: not downloaded yet; `downloaded`: downloaded at least once (it can be downloaded again). */
export type PrintFileState = "generating" | "ready" | "downloaded" | "failed";

export type BatchSummary = {
  id: string;
  /** Display number, e.g. B-0001. */
  code: string;
  name: string;
  size: number;
  status: "generating" | "ready" | "failed";
  createdAt: string;
  printFile: { state: PrintFileState; downloadedAt: string | null };
  counts: Partial<Record<CodeStatus, number>>;
  /** A few public ids for the thumbnails. */
  preview: string[];
};

export type OwnerUserRow = {
  id: string;
  email: string;
  name: string;
  businessName: string | null;
  phone: string | null;
  status: AccountStatus;
  kind: ProfileKind | null;
  slug: string | null;
  createdAt: string;
  approvedAt: string | null;
  activatedAt: string | null;
  /** Business name, or the person's name for a personal page (or when no business name was given). */
  displayName: string;
  card: {
    publicId: string;
    status: CodeStatus;
    batch: BatchRef;
    signupsUsed: number;
    signupLimit: number;
  } | null;
  /** The request the owner checks before approving: when it was sent and from what device. */
  signup: { claimId: string; status: string; createdAt: string; device: string } | null;
  awaitingCode: boolean;
  approvalCode: { sentAt: string; expiresAt: string; tries: number } | null;
  /** Resend reported the address as bounced or as marking our email spam; emails to it are skipped. */
  emailProblem: "bounce" | "complaint" | "manual" | null;
  /** The shop asked for its account and data to be deleted; not erased yet. */
  deletion: { requestedAt: string; reason: string | null } | null;
  /** Erased by the owner: the account is anonymised and its cards are retired. */
  erasedAt: string | null;
};

export type UserList = { users: OwnerUserRow[]; total: number; counts: Record<AccountStatus, number> };

export type OwnerCodeRow = {
  publicId: string;
  status: CodeStatus;
  batch: BatchRef;
  createdAt: string;
  signupsUsed: number;
  account: { id: string; businessName: string | null; email: string } | null;
  /** Business, or the person for a personal page, behind a set-up or waiting card; null for blank cards. */
  title: string | null;
  /** The account's email (or the waiting sign-up's): its main ID. Null for blank cards. */
  email: string | null;
  slug: string | null;
  /** The owner switched this one card off; Activate switches it on again. */
  switchedOff: boolean;
  /** The account's person (cards with an account only). */
  owner: { name: string } | null;
  /** The account's page type, null until they pick one. */
  kind: ProfileKind | null;
  /** Active cards: QR scans + NFC taps and visitors (counted once per day) over the last 30 days. */
  stats: { scans: number; visitors: number } | null;
};

export type CodeCounts = Record<CodeStatus | "all", number>;
export type CodeList = { codes: OwnerCodeRow[]; total: number; counts: CodeCounts };

export type Overview = {
  cards: { total: number; byStatus: Record<CodeStatus, number> };
  pendingSignups: number;
  pending: { id: string; email: string; name: string; businessName: string | null; createdAt: string }[];
  recentBatches: BatchSummary[];
  /** Resend quota used up: emails wait until `until` (null while sending works). */
  emailPause: { scope: "daily" | "monthly"; until: string; waiting: number } | null;
};

export type Business = {
  profileId: string;
  userId: string;
  slug: string;
  kind: ProfileKind | null;
  name: string;
  category: string;
  initials: string;
  background: string | null;
  preset: string | null;
  template: string | null;
  links: { id: string; kind: LinkKind; label: string }[];
  publishedAt: string | null;
  owner: { name: string; email: string };
  accountStatus: AccountStatus;
  /** The main card (My QR). */
  card: { publicId: string; status: CodeStatus };
  /** Views (QR + NFC + shared link) and visitors (counted once per day) over the last 30 days. */
  traffic30: { views: number; visitors: number };
  /** Every card of the shop that isn't replaced for good. */
  cards: { publicId: string; status: CodeStatus; switchedOff: boolean }[];
  /** Plain problems of the published page; empty when it looks good. */
  health: PageIssue[];
};

/** Every shop together, from GET /api/owner/analytics (counted on the server). */
export type PlatformAnalytics = {
  series: { label: string; views: number; clicks: number }[];
  totals: { views: number; qrScans: number; nfcTaps: number; linkViews: number; visitors: number; clicks: number; approxClicks: number };
  top: { userId: string; name: string; slug: string | null; views: number; visitors: number }[];
};

/** One shop for the details page (GET /api/owner/users/{id}). No IP address is ever in it. */
export type UserDetail = {
  account: OwnerUserRow;
  cards: {
    publicId: string;
    status: CodeStatus;
    switchedOff: boolean;
    batch: BatchRef;
    createdAt: string;
    soldAt: string | null;
    stats30: { scans: number; visitors: number };
  }[];
  page: {
    slug: string;
    kind: ProfileKind | null;
    publishedAt: string | null;
    publishedVersion: number;
    hasUnpublishedChanges: boolean;
    live: boolean;
    health: PageIssue[];
  } | null;
  signIns: { lastSignInAt: string | null; sessions: { device: string; createdAt: string; lastSeenAt: string; expiresAt: string }[] };
  timeline: { at: string; action: string; by: "owner" | "shop" | "system" }[];
};

export type OwnerMe = { user: { id: string; email: string; name: string; role: string; consoleRole: "superadmin" | "admin" }; session: { expiresAt: string }; stepUp: { fresh: boolean; until: string | null } };

/**
 * Owner endpoints answer 404 both for "no such thing" and "no owner session". When a call gets 404,
 * check the session once; if it ended (after 7 days, or signed out elsewhere), go to the console sign-in.
 */
async function owner<T>(path: string, opts: Parameters<typeof api>[1] = {}): Promise<T> {
  try {
    return await api<T>(path, opts);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && path !== "/api/owner/me") {
      const signedIn = await api("/api/owner/me").then(
        () => true,
        () => false,
      );
      // A full page load on purpose: nothing of the ended session stays in memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      if (!signedIn) window.location.assign(`${OWNER_BASE}/login`);
    }
    throw error;
  }
}

const query = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
};

const post = <T>(path: string, body: unknown = {}) => owner<T>(path, { method: "POST", body });

/* ---------- reads ---------- */

export const ownerMe = () => owner<OwnerMe>("/api/owner/me");
export const getOverview = () => owner<Overview>("/api/owner/overview");
export const listBatches = () => owner<{ batches: BatchSummary[] }>("/api/owner/batches");
export const getBatch = (id: string) => owner<{ batch: BatchSummary }>(`/api/owner/batches/${encodeURIComponent(id)}`);
export const listUsers = (p: { status?: AccountStatus; q?: string; limit?: number; offset?: number }) => owner<UserList>(`/api/owner/users${query(p)}`);
export const listCodes = (p: { status?: CodeStatus; group?: "active" | "inactive"; q?: string; batch?: string; limit?: number; offset?: number }) => owner<CodeList>(`/api/owner/codes${query(p)}`);
export const listBusinesses = (q?: string) => owner<{ businesses: Business[] }>(`/api/owner/businesses${query({ q })}`);
export const getPlatformAnalytics = (days: 7 | 30) => owner<PlatformAnalytics>(`/api/owner/analytics${query({ days })}`);
export const getUserDetail = (userId: string) => owner<UserDetail>(`/api/owner/users/${encodeURIComponent(userId)}`);
/** One shop's numbers, the same report the shop sees on its dashboard. */
export const getUserAnalytics = (userId: string, days: RangeDays) => owner<Analytics>(`/api/owner/users/${encodeURIComponent(userId)}/analytics${query({ days })}`);

/* ---------- batches ---------- */

export const createBatch = (name: string, count: number) => post<{ id: string; code: string; status: "generating" }>("/api/owner/batches", { name, count });
/** The print file (ZIP: a PDF of the card fronts and a CSV of ids and links). Can be downloaded again. */
export const downloadPrintFile = (id: string) => download(`/api/owner/batches/${encodeURIComponent(id)}/print-file`, { method: "POST", body: {} });
/** The printed cards have arrived: the batch's waiting cards go In stock. */
export const stockBatch = (id: string) => post<{ ok: true; cards: number }>(`/api/owner/batches/${encodeURIComponent(id)}/stock`);
/** The list of ids, links and statuses. Step-up. */
export const exportBatch = (id: string) => download(`/api/owner/batches/${encodeURIComponent(id)}/export`);
/* ---------- cards ---------- */

export const releaseCard = (publicId: string) => post<{ ok: true; card: { publicId: string; status: "in_stock" } }>(`/api/owner/codes/${encodeURIComponent(publicId)}/release`);
/** Puts an In stock card On hold so it can't be set up. */
export const deactivateCard = (publicId: string) => post<{ ok: true }>(`/api/owner/codes/${encodeURIComponent(publicId)}/deactivate`);
/**
 * Binds an in-stock card to the same account as a damaged or lost one. Step-up.
 * `keepOld`: the old card keeps working too; otherwise it is switched off (it can be switched on again).
 */
export const replaceCard = (publicId: string, newPublicId: string, reason: string, keepOld: boolean) =>
  post<{ ok: true; old: { publicId: string; status: "active" | "suspended" }; new: { publicId: string; status: "active" } }>(
    `/api/owner/codes/${encodeURIComponent(publicId)}/replace`,
    { newPublicId, reason, keepOld },
  );
type CardAnswer = { ok: true; card: { publicId: string; status: CodeStatus } };
/** One card stops opening the page; the shop's other cards keep working. */
export const switchCardOff = (publicId: string) => post<CardAnswer>(`/api/owner/codes/${encodeURIComponent(publicId)}/switch-off`);
/** A switched-off card opens the page again. */
export const switchCardOn = (publicId: string) => post<CardAnswer>(`/api/owner/codes/${encodeURIComponent(publicId)}/switch-on`);

/* ---------- more cards for a shop (all step-up) ---------- */

/** Most cards (or copies) one action can make; the server checks the same number. */
export const MAX_CARDS_PER_ACTION = 50;
/** An in-stock card becomes another active card of the shop. */
export const addStockCard = (userId: string, publicId: string) => post<CardAnswer>(`/api/owner/users/${encodeURIComponent(userId)}/cards/add`, { publicId });
/** Same card: a print file (ZIP) with `copies` fronts of this card. */
export const reprintCard = (publicId: string, copies: number) =>
  download(`/api/owner/codes/${encodeURIComponent(publicId)}/reprint`, { method: "POST", body: { copies } });
/** New card: `count` new cards bound to the shop, and their print file (ZIP). */
export const issueCards = (userId: string, count: number) => download(`/api/owner/users/${encodeURIComponent(userId)}/cards`, { method: "POST", body: { count } });

/* ---------- sign-ups and accounts ---------- */

/** Approve: emails a 6-digit approval code (never returned here). Step-up. */
export const approveClaim = (userId: string) => post<{ ok: true; slug: string }>(`/api/owner/users/${encodeURIComponent(userId)}/approve`);
/** Emails a new approval code; the old one stops working. Step-up. */
export const resendByOwner = (userId: string) => post<{ ok: true; waitFor: number }>(`/api/owner/users/${encodeURIComponent(userId)}/resend-code`);
/** Deletes the sign-up; the card goes back In stock (or On hold after the 3rd). */
export const rejectClaim = (userId: string) => post<{ ok: true; card: { publicId: string; status: CodeStatus } }>(`/api/owner/users/${encodeURIComponent(userId)}/reject`);
/** Deletes an approved account that never entered its code; the card goes back In stock (or On hold). Step-up. */
export const cancelApproval = (userId: string) =>
  post<{ ok: true; card: { publicId: string; status: CodeStatus } }>(`/api/owner/users/${encodeURIComponent(userId)}/cancel-approval`);
/** Rejects as suspected fraud and puts the card On hold. */
export const holdClaim = (userId: string) => post<{ ok: true; card: { publicId: string; status: CodeStatus } }>(`/api/owner/users/${encodeURIComponent(userId)}/hold`);
export const suspendUser = (userId: string) => post<{ ok: true }>(`/api/owner/users/${encodeURIComponent(userId)}/suspend`);
export const reactivateUser = (userId: string) => post<{ ok: true }>(`/api/owner/users/${encodeURIComponent(userId)}/reactivate`);
/** Step-up. Only for a shop with an open deletion request; `confirm` is what the owner typed (must be ERASE). */
export const eraseUser = (userId: string, confirm: string) => post<{ ok: true; cards: string[] }>(`/api/owner/users/${encodeURIComponent(userId)}/erase`, { confirm });

/* ---------- console accounts (superadmin only) ---------- */

export type ConsoleAccountRow = {
  id: string;
  name: string;
  email: string;
  role: "superadmin" | "admin";
  /** invited: the set-password link was sent and not used yet; disabled: can't sign in until enabled. */
  state: "active" | "invited" | "disabled";
  inviteExpiresAt: string | null;
  createdAt: string;
  /** The signed-in account. */
  you: boolean;
};
export type ConsoleSeats = { used: number; max: number };
export type ConsoleAccountList = { accounts: ConsoleAccountRow[]; seats: { admins: ConsoleSeats; superadmins: ConsoleSeats } };

const adminPath = (userId: string, action: string) => `/api/owner/admins/${encodeURIComponent(userId)}/${action}`;
export const listConsoleAccounts = () => owner<ConsoleAccountList>("/api/owner/admins");
/** Emails a 24-hour set-password link to a new admin. Step-up. 409 admin_limit / email_taken. */
export const inviteAdmin = (name: string, email: string) => post<{ ok: true; id: string }>("/api/owner/admins", { name, email });
/** The following need step-up. */
export const resendInvite = (userId: string) => post<{ ok: true }>(adminPath(userId, "resend-invite"));
export const cancelInvite = (userId: string) => post<{ ok: true }>(adminPath(userId, "cancel-invite"));
export const disableAccount = (userId: string) => post<{ ok: true; sessionsRevoked: number }>(adminPath(userId, "disable"));
export const enableAccount = (userId: string) => post<{ ok: true }>(adminPath(userId, "enable"));
export const removeAccount = (userId: string) => post<{ ok: true }>(adminPath(userId, "remove"));
export const demoteAccount = (userId: string) => post<{ ok: true }>(adminPath(userId, "demote"));
/** Actions that need the email code: add or promote a superadmin; disable, remove or demote another superadmin. */
export type SuperadminIntent = { kind: "invite"; name: string; email: string } | { kind: "promote" | "disable" | "remove" | "demote"; userId: string };
/** Emails a 6-digit code to the signed-in superadmin for this action (no step-up: the code is the proof). */
export const startSuperadmin = (intent: SuperadminIntent) =>
  intent.kind === "invite"
    ? post<{ ok: true; expiresIn: number; resendIn: number }>("/api/owner/superadmins/start", { kind: "invite", name: intent.name, email: intent.email })
    : post<{ ok: true; expiresIn: number; resendIn: number }>(adminPath(intent.userId, `${intent.kind}/start`));
/** The emailed code; the server runs the action it stored at start. */
export const confirmSuperadmin = (code: string) => post<{ ok: true; action: SuperadminIntent["kind"]; id: string }>("/api/owner/superadmins/confirm", { code });

/* ---------- loading hook ---------- */

/**
 * Loads `fetcher()` and reloads whenever `key` changes. Older answers that arrive late are ignored.
 */
export function useLoad<T>(key: string, fetcher: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: "" });
  const [tick, setTick] = useState(0);
  const latest = useRef(fetcher);

  useEffect(() => {
    latest.current = fetcher;
  });

  useEffect(() => {
    let live = true;
    latest
      .current()
      .then((data) => live && setState({ key, data }))
      .catch((error: unknown) => live && setState((s) => ({ key, data: s.data, error: error instanceof Error ? error.message : "Couldn't load this." })));
    return () => {
      live = false;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state.data, error: state.error, loading: state.key !== key, reload };
}

/** Waits `ms` after the last change of `value` (search boxes). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setOut(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return out;
}
