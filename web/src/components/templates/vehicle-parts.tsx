"use client";

import { BellRing, Check, Phone, ShieldCheck, UserRound } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useContext, useState } from "react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { Turnstile } from "@/components/ui/turnstile";
import { api, ApiError, errorText } from "@/lib/api";
import { cn } from "@/lib/cn";
import { phoneHref } from "@/lib/link-href";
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
 * The car owner's details as the owner entered them (prefilled from the account), with a "Call driver"
 * button when there is a number (sec doc 6b). Only the fields that are filled in are shown.
 */
export function OwnerCard({ profile, className }: { profile: Profile; className?: string }) {
  // Only the live page dials: previews (landing page, onboarding) show the sample page's number too.
  const live = useContext(LiveContext);
  const name = profile.vehicle?.owner?.trim();
  const phone = profile.vehicle?.phone?.trim();
  if (!name && !phone) return null;
  return (
    <div className={cn("t-surface t-card-r flex flex-col gap-3.5 p-4 text-left", className)}>
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-(--t-accent) text-(--t-on-accent)">
          <UserRound className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-(--t-muted)">Gaadi owner</p>
          {name && <p className="truncate text-base leading-snug font-bold">{name}</p>}
          {phone && <p className="font-mono text-sm font-semibold tracking-wide">{phone}</p>}
        </div>
      </div>
      {phone && (
        <a href={live ? phoneHref(phone) : "#"} className="t-btn t-btn-center t-fill">
          <Phone className="size-[1.1em]" /> Call driver
        </a>
      )}
    </div>
  );
}

/**
 * Preset alerts. On the live page each tap goes to POST /api/alerts/{slug} (3 per car per network per
 * 10 minutes, 30 per car per day, robot check from the 2nd alert), which emails the owner. When the
 * email could not be sent, the visitor is told so (and pointed at "Call driver" when there is a number).
 * Previews only show the confirmation.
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
      const res = await api<{ ok: true; delivered: boolean }>(`/api/alerts/${encodeURIComponent(profile.slug)}`, {
        method: "POST",
        body: { message: index, ...(turnstileToken ? { turnstileToken } : {}) },
      });
      setCheck(null);
      if (res.delivered) show(true, "Owner ko bata diya");
      else show(false, profile.vehicle?.phone?.trim() ? "Alert nahi gaya. Driver ko call karo." : "Alert nahi gaya. Thodi der baad try karo.");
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
