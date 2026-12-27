"use client";
import { CirclePlay, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { ButtonLink } from "@/components/ui/button";
import { OWNER_BASE } from "@/lib/brand";

const KEY = "dtt-owner-guide-seen";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** First visits: point the owner to the demo. Hidden for good once closed or opened on this device. */
export function GuideBanner() {
  const show = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return !window.localStorage.getItem(KEY);
      } catch {
        return false;
      }
    },
    () => false,
  );
  const dismiss = () => {
    try {
      window.localStorage.setItem(KEY, "1");
    } catch {
      /* private mode: the banner just stays */
    }
    listeners.forEach((l) => l());
  };
  if (!show) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-3xl border-2 border-ink bg-paper p-4">
      <CirclePlay className="size-8 shrink-0" />
      <div className="min-w-[12rem] flex-1">
        <p className="font-bold">New here? Watch how it works.</p>
        <p className="text-sm text-slate">Making cards, approving sign-ups and switching cards off, step by step.</p>
      </div>
      <ButtonLink href={`${OWNER_BASE}/help`} onClick={dismiss}>
        Watch the demo
      </ButtonLink>
      <button type="button" onClick={dismiss} aria-label="Hide" className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-mist">
        <X className="size-5" />
      </button>
    </div>
  );
}
