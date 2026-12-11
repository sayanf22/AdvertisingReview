"use client";

import { useCallback, useEffect, useState } from "react";
import { findAccount } from "./accounts";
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

export function isPublished(email: string) {
  try {
    return localStorage.getItem(pubKey(email)) === "1" || !!findAccount(email)?.businessSlug;
  } catch {
    return false;
  }
}

export function setPublished(email: string) {
  localStorage.setItem(pubKey(email), "1");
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
