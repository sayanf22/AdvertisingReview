"use client";

import { useCallback, useEffect, useState } from "react";
import { findAccount, readAccounts, updateAccount } from "./accounts";
import { blankProfile, getProfile, normalizeProfile, starterProfile } from "./profiles";
import type { Profile } from "./types";

/**
 * Demo persistence for the signed-in user's page (localStorage per email).
 * Backend: GET/PUT /api/me/profile with the same Profile shape.
 */
const key = (email: string) => `ar-draft-v3:${email}`;
const pubKey = (email: string) => `ar-published-v3:${email}`;

export function initialsOf(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

export function saveDraft(email: string, profile: Profile) {
  try {
    localStorage.setItem(key(email), JSON.stringify(profile));
  } catch {
    /* storage full or unavailable: images are large; the backend stores files separately */
  }
}

export function loadDraft(email: string): Profile {
  const acc = findAccount(email);
  try {
    const raw = localStorage.getItem(key(email));
    if (raw) {
      const p = JSON.parse(raw) as Profile;
      if (p.kind && p.style) return normalizeProfile(p);
    }
  } catch {
    /* ignore */
  }
  const sample = acc?.businessSlug ? getProfile(acc.businessSlug) : undefined;
  if (sample) return structuredClone(sample);
  return acc?.kind ? starterProfile(acc.kind, acc.businessName) : blankProfile(acc?.businessName ?? "");
}

/* ---------- published version ----------
 * The editor changes the draft only. "Publish" copies the draft into the published
 * version, and the live page (/p/{slug}) shows only the published version.
 * Backend: POST /api/me/publish copies profiles.draft → profiles.published on the server
 * (see docs/qr-claim-implementation-plan.md, "Draft and published versions").
 */
const slugKey = (slug: string) => `ar-slug-v1:${slug}`;
export const PUBLISH_EVENT = "ar-published-change";

type Published = { profile: Profile; publishedAt: string };

function readPublished(email: string): Published | undefined {
  try {
    const raw = localStorage.getItem(pubKey(email));
    if (!raw || raw === "1") return undefined;
    const p = JSON.parse(raw) as Published;
    return p?.profile?.kind && p.profile.style ? { profile: normalizeProfile(p.profile), publishedAt: p.publishedAt } : undefined;
  } catch {
    return undefined;
  }
}

/** What visitors see now: the last published version, or the starting sample page for seeded demo accounts. */
export function loadPublished(email: string): Profile | undefined {
  const own = readPublished(email)?.profile;
  if (own) return own;
  const slug = findAccount(email)?.businessSlug;
  const sample = slug ? getProfile(slug) : undefined;
  return sample ? normalizeProfile(structuredClone(sample)) : undefined;
}

export function isPublished(email: string) {
  try {
    return !!loadPublished(email);
  } catch {
    return false;
  }
}

/** True when the draft differs from what visitors see. */
export function hasUnpublishedChanges(email: string, draft: Profile) {
  const live = loadPublished(email);
  if (!live) return true;
  const strip = (p: Profile) => stable(normalizeProfile(structuredClone({ ...p, slug: "" })));
  return strip(live) !== strip(draft);
}

/** JSON with sorted keys and no undefined values, so key order never counts as a change. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "page";

/** Demo only: give a new account a page address. The backend assigns the slug on the server at approval. */
function ensureSlug(email: string, name: string) {
  const acc = findAccount(email);
  if (acc?.businessSlug) return acc.businessSlug;
  const base = slugify(name || acc?.businessName || "page");
  let slug = base;
  const taken = (s: string) =>
    !!getProfile(s) || (localStorage.getItem(slugKey(s)) ?? email) !== email || readAccounts().some((a) => a.businessSlug === s && a.email !== email);
  for (let i = 2; taken(slug); i++) slug = `${base}-${i}`;
  updateAccount(email, { businessSlug: slug });
  return slug;
}

/** Copies the draft to the live page. Returns the page slug, or an error message. */
export function publishDraft(email: string, draft: Profile): { slug: string } | { error: string } {
  try {
    const slug = ensureSlug(email, draft.name);
    const profile = { ...normalizeProfile(structuredClone(draft)), slug };
    localStorage.setItem(pubKey(email), JSON.stringify({ profile, publishedAt: new Date().toISOString() } satisfies Published));
    localStorage.setItem(slugKey(slug), email);
    window.dispatchEvent(new Event(PUBLISH_EVENT));
    return { slug };
  } catch {
    return { error: "This demo stores pages in your browser and it is full. Remove a few photos and publish again." };
  }
}

/** Demo only: the live page reads the published version saved in this browser for a slug. */
export function loadPublishedBySlug(slug: string): Profile | undefined {
  try {
    const email = localStorage.getItem(slugKey(slug));
    if (!email || findAccount(email)?.businessSlug !== slug) return undefined;
    return readPublished(email)?.profile;
  } catch {
    return undefined;
  }
}

/** Re-renders when anything is published (this tab or another tab). */
export function usePublishTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    window.addEventListener(PUBLISH_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(PUBLISH_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);
  return tick;
}

export function useDraft(email: string | null | undefined) {
  const [profile, setProfile] = useState<Profile>(() => blankProfile());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!email) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate from storage after mount
    setProfile(loadDraft(email));
    setReady(true);
  }, [email]);

  useEffect(() => {
    if (ready && email) saveDraft(email, profile);
  }, [profile, ready, email]);

  const update = useCallback((patch: Partial<Profile>) => {
    setProfile((p) => {
      const next = { ...p, ...patch };
      if (patch.name !== undefined) next.initials = initialsOf(patch.name);
      return next;
    });
  }, []);

  return { profile, update, ready, replace: setProfile };
}
