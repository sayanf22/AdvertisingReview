"use client";

import { useCallback, useEffect, useState } from "react";
import { batches as seedBatches, codesForBatch } from "./codes";
import type { Batch, CodeStatus, QrCode } from "./types";

/**
 * DEMO stores (localStorage). In production all of this is server state, changed only by
 * owner/staff actions that are checked, rate limited and written to the audit log.
 */
const BATCH_KEY = "ar-admin-batches";
const CODE_KEY = "ar-code-state-v2";
const PRINT_KEY = "ar-print-used-v2";
const GUARD_KEY = "ar-qr-guard-v1";
const EVENT = "ar-codes-change";

type CodeOverride = { status: CodeStatus; soldAt?: string; accountEmail?: string };

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event(EVENT));
}

export function readOverrides(): Record<string, CodeOverride> {
  return read(CODE_KEY, {});
}

/**
 * Moves a code to a new state. Enforces the same rules the database will:
 * an active (bound) code never goes back, and a retired code is never reused.
 */
export function setCodeState(id: string, status: CodeStatus, extra: Partial<CodeOverride> = {}, current?: CodeStatus) {
  const all = readOverrides();
  const now = all[id]?.status ?? current;
  if (now === "retired") return false;
  if (now === "active" && status !== "retired") return false;
  all[id] = { ...all[id], ...extra, status };
  write(CODE_KEY, all);
  return true;
}

export function applyOverrides(codes: QrCode[], o = readOverrides()): QrCode[] {
  return codes.map((c) => (o[c.id] ? { ...c, status: c.status === "active" ? c.status : o[c.id]!.status } : c));
}

export function useBatches() {
  const [local, setLocal] = useState<Batch[]>([]);
  const [overrides, setOverrides] = useState<Record<string, CodeOverride>>({});

  useEffect(() => {
    const sync = () => {
      setLocal(read(BATCH_KEY, []));
      setOverrides(readOverrides());
    };
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const add = useCallback((name: string, count: number) => {
    const existing = read<Batch[]>(BATCH_KEY, []);
    const nextNum = [...existing, ...seedBatches].reduce((max, b) => Math.max(max, Number(b.id.slice(2)) || 0), 0) + 1;
    const batch: Batch = { id: `B-${String(nextNum).padStart(4, "0")}`, name, count, createdAt: new Date().toISOString().slice(0, 10) };
    write(BATCH_KEY, [batch, ...existing]);
    return batch;
  }, []);

  const batches = [...local, ...seedBatches];
  return { batches, add, overrides, isLocal: (id: string) => local.some((b) => b.id === id) };
}

export function codesFor(batches: Batch[], overrides: Record<string, CodeOverride> = {}): QrCode[] {
  return applyOverrides(
    batches.flatMap((b) => codesForBatch(b)),
    overrides,
  );
}

/** The one-time print file (demo flag). Production: download once within 24 h after step-up 2FA, then deleted. */
export const printUsed = (batchId: string) => read<string[]>(PRINT_KEY, []).includes(batchId);
export const markPrintUsed = (batchId: string) => write(PRINT_KEY, [...read<string[]>(PRINT_KEY, []), batchId]);

/**
 * Per-card abuse counters (demo). Production: rows in PostgreSQL, updated in the same transaction
 * as the check, plus per-IP and global counters in rate-limiter-flexible.
 * - `fails`: wrong card codes in the current window; `total`: wrong card codes ever (until released)
 * - `lockedUntil`: epoch ms; `requests`: sign-up requests sent from this card
 */
export type QrGuard = { fails: number; total: number; lockedUntil?: number; requests: number };
const emptyGuard: QrGuard = { fails: 0, total: 0, requests: 0 };

export function readGuard(id: string): QrGuard {
  return { ...emptyGuard, ...read<Record<string, QrGuard>>(GUARD_KEY, {})[id] };
}

export function writeGuard(id: string, g: QrGuard) {
  write(GUARD_KEY, { ...read<Record<string, QrGuard>>(GUARD_KEY, {}), [id]: g });
}

/** Owner: put a held card back on sale with fresh counters. */
export function releaseCard(id: string) {
  writeGuard(id, emptyGuard);
  setCodeState(id, "sold", { accountEmail: undefined }, "held");
}

export function formatDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[(m ?? 1) - 1]} ${y}`;
}

export function downloadCsv(filename: string, rows: string[][]) {
  // Prefix cells that start with = + - @ so spreadsheets do not run them as formulas (CSV injection).
  const cell = (c: string) => `"${(/^[=+\-@]/.test(c) ? `'${c}` : c).replace(/"/g, '""')}"`;
  const csv = rows.map((r) => r.map(cell).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
