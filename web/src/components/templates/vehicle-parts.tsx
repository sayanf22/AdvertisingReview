"use client";

import { BellRing, Check, ShieldCheck } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useContext, useState } from "react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { Turnstile } from "@/components/ui/turnstile";
import { api, ApiError, errorText } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { EditContext, LinkA, LiveContext } from "./parts";

/** Hinglish title: Hindi meaning, written in English letters. */
export function GaadiTitle({ className }: { className?: string }) {
  return <span className={cn("t-h1 block leading-none font-extrabold tracking-tight", className)}>Gaadi Hatao</span>;
}

/** Indian-style number plate. */
export function Plate({ plate, big }: { plate: string; big?: boolean }) {
  return (
    <span className={cn("inline-flex max-w-full items-stretch overflow-hidden rounded-lg border-2 border-[#0a0a0a] bg-white text-[#0a0a0a] shadow-sm", big ? "h-16" : "h-12")}>
      <span className={cn("flex flex-col items-center justify-center bg-[#1d4ed8] font-bold text-white", big ? "w-8 text-[10px]" : "w-6 text-[8px]")}>
        IND
      </span>
      {/* Capped by screen width too, so the plate never runs off a phone even with large text settings. */}
      <span className={cn("flex items-center font-mono font-extrabold tracking-[0.12em] whitespace-nowrap", big ? "px-3 text-[min(1.6rem,6.6vw)] sm:px-4" : "px-3 text-[min(1.125rem,5vw)]")}>
        {plate || "XX 00 XX 0000"}
      </span>
    </span>
  );
}

/**
 * Preset alerts. On the live page each tap goes to POST /api/alerts/{slug} (3 per car per network per
 * 10 minutes, 30 per car per day, robot check from the 2nd alert); the owner's number is never sent to
 * the browser. Previews only show the confirmation.
 */
export function AlertButtons({ profile }: { profile: Profile }) {
  const { editing } = useContext(EditContext);
  const live = useContext(LiveContext);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [check, setCheck] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const messages = profile.vehicle?.messages ?? [];

  const show = (ok: boolean, text: string) => {
    setToast({ ok, text });
    window.setTimeout(() => setToast(null), 2600);
  };

  const send = async (index: number, turnstileToken?: string) => {
    if (editing || busy) return;
    if (!live) return show(true, "Owner ko bata diya");
    setBusy(true);
    try {
      await api(`/api/alerts/${encodeURIComponent(profile.slug)}`, { method: "POST", body: { message: index, ...(turnstileToken ? { turnstileToken } : {}) } });
      setCheck(null);
      show(true, "Owner ko bata diya");
    } catch (error) {
      if (error instanceof ApiError && error.code === "turnstile_required") {
        // A fresh widget (and token) for every check: tokens work once.
        setAttempt((a) => a + 1);
        setCheck(index);
      } else {
        setCheck(null);
        show(false, errorText(error));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <p className="mb-3 text-sm font-semibold">Tap karo, owner ko alert jayega</p>
      <div className="grid grid-cols-2 gap-2.5">
        {messages.map((msg, i) => (
          <button
            key={msg}
            type="button"
            onClick={() => void send(i)}
            className="t-surface t-card-r flex min-h-[5.25rem] flex-col items-start justify-between gap-2 p-3.5 text-left transition-transform active:scale-[0.97]"
          >
            <BellRing className="size-[1.15rem]" />
            <span className="text-[13px] leading-snug font-semibold">{msg}</span>
          </button>
        ))}
      </div>
      {check !== null && <Turnstile key={attempt} action="vehicle_alert" onToken={(t) => t && void send(check, t)} className="mt-3" />}
      <AnimatePresence>
        {toast && (
          <m.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            className="t-fill t-card-r absolute inset-x-0 -bottom-3 flex translate-y-full items-center gap-2.5 px-4 py-3 text-sm font-semibold shadow-lg"
            role="status"
          >
            {toast.ok && <Check className="size-4" strokeWidth={3} />} {toast.text}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function OwnerButtons({ profile }: { profile: Profile }) {
  return (
    <div className="space-y-2.5">
      {profile.links.map((l, i) => (
        <LinkA key={l.id} link={l} profile={profile} className={cn("t-btn t-btn-center", i === 0 ? "t-fill" : "t-surface")}>
          <LinkIcon kind={l.kind} className="size-[1.1em]" />
          {l.label || linkKindLabel[l.kind]}
        </LinkA>
      ))}
    </div>
  );
}

export function PrivacyNote({ text }: { text: string }) {
  return (
    <p className="flex items-center justify-center gap-2 text-center text-[13px] font-medium text-(--t-muted)">
      <ShieldCheck className="size-4 shrink-0" /> {text}
    </p>
  );
}
