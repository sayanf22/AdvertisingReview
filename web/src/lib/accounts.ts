"use client";

import { useCallback, useEffect, useState } from "react";
import type { Account, AccountStatus } from "./types";

/**
 * Demo account store (localStorage). In production this lives in PostgreSQL and is
 * only changed by server-side handlers; see docs/security-and-backend-flow.md.
 */
const KEY = "ar-accounts-v2";
const EVENT = "ar-accounts-change";

export const seedAccounts: Account[] = [
  { email: "mehra@demo.in", ownerName: "Rakesh Mehra", businessName: "Mehra Sweets", businessSlug: "mehra-sweets", kind: "business", status: "approved", source: "owner", createdAt: "2026-11-28" },
  { email: "spice@demo.in", ownerName: "Imran Ali", businessName: "Spice Route Kitchen", businessSlug: "spice-route", kind: "menu", status: "approved", source: "owner", createdAt: "2026-11-28" },
  { email: "aarav@demo.in", ownerName: "Aarav Sen", businessName: "Aarav Sen", businessSlug: "aarav-sen", kind: "personal", status: "approved", source: "owner", createdAt: "2026-11-29" },
  { email: "car@demo.in", ownerName: "Deb Roy", businessName: "Deb's car", businessSlug: "car-tr01", kind: "vehicle", status: "approved", source: "owner", createdAt: "2026-12-01" },
  { email: "urbancuts@demo.in", ownerName: "Aman Verma", businessName: "Urban Cuts", businessSlug: "urban-cuts", kind: "business", status: "approved", source: "owner", createdAt: "2026-12-02" },
  { email: "first@demo.in", ownerName: "Tania Saha", businessName: "Tania's Kitchen", status: "approved", source: "owner", createdAt: "2026-12-10" },
  { email: "fitzone@demo.in", ownerName: "Karan Singh", businessName: "FitZone Gym", businessSlug: "fitzone-gym", kind: "business", status: "suspended", source: "owner", createdAt: "2026-12-03" },
  { email: "new.shop@demo.in", ownerName: "Ritu Paul", businessName: "Paul Stationers", phone: "98xxxxxx10", status: "pending", source: "request", createdAt: "2026-12-09" },
  { email: "chai.corner@demo.in", ownerName: "Sunil Roy", businessName: "Chai Corner", status: "pending", source: "request", createdAt: "2026-12-10" },
];

export const normalizeEmail = (e: string) => e.trim().toLowerCase();
export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

export function readAccounts(): Account[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Account[]) : seedAccounts;
  } catch {
    return seedAccounts;
  }
}

function write(list: Account[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  window.dispatchEvent(new Event(EVENT));
}

export function findAccount(email: string) {
  const e = normalizeEmail(email);
  return readAccounts().find((a) => a.email === e);
}

export function upsertAccount(acc: Account) {
  const list = readAccounts().filter((a) => a.email !== acc.email);
  write([acc, ...list]);
}

/** Removes a sign-up that was rejected, so the person can sign up again from their card. */
export function removeAccount(email: string) {
  write(readAccounts().filter((a) => a.email !== normalizeEmail(email)));
}

export function updateAccount(email: string, patch: Partial<Account>) {
  write(readAccounts().map((a) => (a.email === email ? { ...a, ...patch } : a)));
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[]>(seedAccounts);

  useEffect(() => {
    const sync = () => setAccounts(readAccounts());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  // Suspending signs the account out everywhere (production: delete its sessions).
  const setStatus = useCallback((email: string, status: AccountStatus) => {
    const v = findAccount(email)?.sessionVersion ?? 0;
    updateAccount(email, status === "suspended" ? { status, sessionVersion: v + 1 } : { status });
  }, []);
  return { accounts, setStatus, upsert: upsertAccount };
}
