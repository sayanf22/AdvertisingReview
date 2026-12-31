"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "./api";
import { blankProfile, normalizeProfile } from "./profiles";
import type { Profile } from "./types";

/**
 * The signed-in user's page (docs/qr-claim-implementation-plan.md section 11.1):
 *
 *   GET  /api/me/profile   → {draft, publishedAt, hasUnpublishedChanges, slug}
 *   PUT  /api/me/profile   saves the draft (autosave, 800 ms after the last change)
 *                          → {publishedAt, hasUnpublishedChanges, slug}, without the draft
 *   POST /api/me/publish   copies the saved draft to the live page (/p/{slug}, every QR scan)
 *
 * The editor only ever changes the draft. Visitors see the published version, rendered on the server.
 */

export function initialsOf(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

type SaveState = { publishedAt: string | null; hasUnpublishedChanges: boolean; slug: string };
type ProfileState = SaveState & { draft: Profile | null };

const SAVE_DELAY_MS = 800;
/** Browsers refuse keepalive bodies over 64 KB. */
const KEEPALIVE_MAX = 60_000;

/** A save started while a screen was closing; the next screen waits for it before loading the draft. */
let closingSave: Promise<unknown> | null = null;

export function useDraft() {
  const [profile, setProfile] = useState<Profile>(() => blankProfile());
  const [ready, setReady] = useState(false);
  const [meta, setMeta] = useState({ publishedAt: null as string | null, changed: false, slug: "" });
  const [saveError, setSaveError] = useState("");
  const [loadError, setLoadError] = useState("");

  const latest = useRef<Profile>(profile);
  const dirty = useRef(false);
  const edits = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef<Promise<unknown> | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      if (closingSave) await closingSave.catch(() => undefined);
      const s = await api<ProfileState>("/api/me/profile");
      if (!live) return;
      if (s.draft) {
        const p = normalizeProfile(s.draft);
        latest.current = p;
        setProfile(p);
      }
      setMeta({ publishedAt: s.publishedAt, changed: s.hasUnpublishedChanges, slug: s.slug });
      setReady(true);
    })().catch((error: unknown) => {
      if (live) setLoadError(errorText(error));
    });
    return () => {
      live = false;
    };
  }, []);

  /** Sends the latest draft now. Resolves to an error text, or null when everything is saved. */
  const flush = useCallback(async (): Promise<string | null> => {
    window.clearTimeout(timer.current);
    while (inflight.current) await inflight.current;
    if (!dirty.current) return null;
    dirty.current = false;
    const seq = edits.current;
    const run = api<SaveState>("/api/me/profile", { method: "PUT", body: { draft: latest.current } }).then(
      (s) => {
        setSaveError("");
        // Edits made while this save was on its way are not in it yet.
        setMeta({ publishedAt: s.publishedAt, slug: s.slug, changed: edits.current !== seq || s.hasUnpublishedChanges });
        return null;
      },
      (error: unknown) => {
        dirty.current = true;
        const text = errorText(error);
        setSaveError(text);
        return text;
      },
    );
    inflight.current = run;
    const result = await run;
    inflight.current = null;
    return result;
  }, []);

  const change = useCallback(
    (next: Profile) => {
      latest.current = next;
      dirty.current = true;
      edits.current += 1;
      setProfile(next);
      setMeta((m) => (m.changed ? m : { ...m, changed: true }));
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush],
  );

  const update = useCallback(
    (patch: Partial<Profile>) => {
      const next = { ...latest.current, ...patch };
      if (patch.name !== undefined) next.initials = initialsOf(patch.name);
      change(next);
    },
    [change],
  );

  const replace = useCallback((next: Profile) => change(next), [change]);

  /** Saves, then publishes the saved draft. Returns the page address or the server's reason. */
  const publish = useCallback(async (): Promise<{ slug: string } | { error: string }> => {
    const failed = await flush();
    if (failed) return { error: failed };
    const seq = edits.current;
    try {
      const r = await api<{ ok: true; slug: string; publishedAt: string }>("/api/me/publish", { method: "POST", body: {} });
      setMeta({ publishedAt: r.publishedAt, slug: r.slug, changed: edits.current !== seq });
      return { slug: r.slug };
    } catch (error) {
      return { error: errorText(error) };
    }
  }, [flush]);

  // Leaving the screen or the page: send what is not saved yet.
  useEffect(() => {
    const leave = () => {
      window.clearTimeout(timer.current);
      if (!dirty.current) return;
      dirty.current = false;
      const body = { draft: latest.current };
      const keepalive = JSON.stringify(body).length < KEEPALIVE_MAX;
      closingSave = api("/api/me/profile", { method: "PUT", body, keepalive }).catch(() => undefined);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  return {
    profile,
    update,
    ready,
    replace,
    flush,
    publish,
    /** Something is published (the QR opens the page). */
    live: !!meta.publishedAt,
    /** The draft differs from the live page, or nothing is published yet. */
    changed: meta.changed,
    slug: meta.slug,
    saveError,
    loadError,
  };
}
