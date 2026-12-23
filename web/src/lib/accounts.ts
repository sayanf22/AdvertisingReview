"use client";

import { useCallback } from "react";
import { listUsers, reactivateUser, suspendUser, useLoad } from "./owner-api";
import type { AccountStatus } from "./types";

/**
 * Accounts for the owner console, read from /api/owner/users (PostgreSQL). Changed only by owner
 * endpoints that check the session and write the audit log.
 */

export const normalizeEmail = (e: string) => e.trim().toLowerCase();
export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

/** One tab of the Users screen (status + search), with the count per status. */
export function useAccounts(filter: { status: AccountStatus; q?: string }) {
  const { data, error, loading, reload } = useLoad(`${filter.status}|${filter.q ?? ""}`, () =>
    listUsers({ status: filter.status, q: filter.q?.trim() || undefined, limit: 100 }),
  );

  // Suspending signs the account out everywhere (the server deletes its sessions).
  const setStatus = useCallback(
    async (userId: string, status: "suspended" | "approved") => {
      await (status === "suspended" ? suspendUser(userId) : reactivateUser(userId));
      reload();
    },
    [reload],
  );

  return {
    accounts: data?.users ?? [],
    counts: data?.counts ?? { pending: 0, approved: 0, suspended: 0, rejected: 0 },
    total: data?.total ?? 0,
    loading,
    error,
    reload,
    setStatus,
  };
}
