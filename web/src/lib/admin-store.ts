"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createBatch, listBatches, listCodes, useLoad, type CodeCounts, type OwnerCodeRow } from "./owner-api";
import type { CodeStatus } from "./types";

/**
 * Owner console state, read from the server. Batches, codes and their states change only through
 * owner/staff endpoints that are checked, rate limited and written to the audit log.
 */

export function useBatches() {
  const { data, error, loading, reload } = useLoad("batches", () => listBatches());
  const add = useCallback(
    async (name: string, count: number) => {
      const batch = await createBatch(name, count);
      reload();
      return batch;
    },
    [reload],
  );
  return { batches: data?.batches ?? [], loading, error, add, reload };
}

const PAGE = 100;

/**
 * Codes from /api/owner/codes with server-side filters, loaded page by page ("Show more").
 * Changing a filter starts again from the first page.
 */
export function useCodes(filters: { status?: CodeStatus; group?: "active" | "inactive"; q?: string; batch?: string }, pageSize = PAGE) {
  const key = `${filters.status ?? ""}|${filters.group ?? ""}|${filters.q ?? ""}|${filters.batch ?? ""}|${pageSize}`;
  const [state, setState] = useState<{ key: string; rows: OwnerCodeRow[]; total: number; counts?: CodeCounts; error?: string }>({ key: "", rows: [], total: 0 });
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const current = useRef({ filters, pageSize });

  useEffect(() => {
    current.current = { filters, pageSize };
  });

  useEffect(() => {
    let live = true;
    const { filters: f, pageSize: size } = current.current;
    listCodes({ status: f.status, group: f.group, q: f.q?.trim() || undefined, batch: f.batch, limit: size, offset: 0 })
      .then((r) => live && setState({ key, rows: r.codes, total: r.total, counts: r.counts }))
      .catch((error: unknown) => live && setState((s) => ({ ...s, key, error: error instanceof Error ? error.message : "Couldn't load the codes." })));
    return () => {
      live = false;
    };
  }, [key, tick]);

  const more = useCallback(async () => {
    const { filters: f, pageSize: size } = current.current;
    setBusy(true);
    try {
      const r = await listCodes({ status: f.status, group: f.group, q: f.q?.trim() || undefined, batch: f.batch, limit: size, offset: state.rows.length });
      setState((s) => (s.key === key ? { ...s, rows: [...s.rows, ...r.codes], total: r.total, counts: r.counts } : s));
    } finally {
      setBusy(false);
    }
  }, [key, state.rows.length]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  return { codes: state.rows, total: state.total, counts: state.counts, error: state.error, loading: state.key !== key, busy, more, reload };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHOP_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "numeric", day: "numeric" });

/** "22 Dec 2026" (shop time, Asia/Kolkata) from an ISO date or date-time. Same text on server and client. */
export function formatDate(iso: string) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const part = (type: string) => Number(SHOP_DAY.formatToParts(d).find((p) => p.type === type)?.value);
  return `${part("day")} ${MONTHS[part("month") - 1]} ${part("year")}`;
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
