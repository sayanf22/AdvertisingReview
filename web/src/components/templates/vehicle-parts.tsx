"use client";

import { BellRing, Check, ShieldCheck } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useContext, useState } from "react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { track } from "@/lib/analytics-track";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { EditContext, LinkA } from "./parts";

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

/** Preset alerts. In production each tap is relayed to the owner by the server; numbers stay hidden. */
export function AlertButtons({ profile }: { profile: Profile }) {
  const { editing } = useContext(EditContext);
  const [sent, setSent] = useState<string | null>(null);
  const messages = profile.vehicle?.messages ?? [];

  const send = (msg: string) => {
    if (editing) return;
    track({ type: "alert", slug: profile.slug, message: msg });
    setSent(msg);
    window.setTimeout(() => setSent(null), 2600);
  };

  return (
    <div className="relative">
      <p className="mb-3 text-sm font-semibold">Tap karo, owner ko alert jayega</p>
      <div className="grid grid-cols-2 gap-2.5">
        {messages.map((msg) => (
          <button
            key={msg}
            type="button"
            onClick={() => send(msg)}
            className="t-surface t-card-r flex min-h-[5.25rem] flex-col items-start justify-between gap-2 p-3.5 text-left transition-transform active:scale-[0.97]"
          >
            <BellRing className="size-[1.15rem]" />
            <span className="text-[13px] leading-snug font-semibold">{msg}</span>
          </button>
        ))}
      </div>
      <AnimatePresence>
        {sent && (
          <m.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            className="t-fill t-card-r absolute inset-x-0 -bottom-3 flex translate-y-full items-center gap-2.5 px-4 py-3 text-sm font-semibold shadow-lg"
            role="status"
          >
            <Check className="size-4" strokeWidth={3} /> Owner ko bata diya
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
