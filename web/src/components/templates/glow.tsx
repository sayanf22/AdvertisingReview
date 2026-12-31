"use client";

import { ChevronRight } from "lucide-react";
import { m } from "motion/react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { About, Avatar, LinkA, SaveContact, Section, sec, stagger } from "./parts";
import { RatingSection } from "./rating-block";

/** Dark page with a soft colour glow, a large logo and roomy button rows. */
export function GlowTemplate({ profile }: { profile: Profile }) {
  const [primary, ...rest] = profile.links;
  const left = sec(profile, "header").align === "left";
  const personal = profile.kind === "personal";
  const solidBg = profile.style.bgType === "solid";

  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="relative flex min-h-full flex-col overflow-hidden px-5 pt-20 pb-10">
      {solidBg && (
        <>
          <span
            aria-hidden
            className="pointer-events-none absolute -top-24 left-1/2 size-[26rem] -translate-x-1/2 rounded-full opacity-45 blur-3xl"
            style={{ background: "var(--t-accent)" }}
          />
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-gradient-to-b from-transparent to-(--t-bg)" />
        </>
      )}

      <Section id="header" profile={profile} as="header" className={cn("relative flex flex-col", left ? "items-start text-left" : "items-center text-center")}>
        <Avatar profile={profile} base={7} className="shadow-[0_20px_50px_-18px_rgb(0_0_0/0.7)] ring-4 ring-white/10" textClassName="text-3xl" />
        <h1 className="t-h1 mt-6 [--t-h1:1.875rem]">{profile.name || "Your name"}</h1>
        {profile.category && <p className="mt-1.5 text-[0.9375rem] font-medium text-(--t-muted)">{profile.category}</p>}
        {profile.tagline && (
          <span className="mt-4 inline-flex items-center gap-2 rounded-full bg-(--t-card) px-3.5 py-1.5 text-[13px] font-semibold">
            <span className="size-1.5 animate-pulse-dot rounded-full bg-(--t-accent)" /> {profile.tagline}
          </span>
        )}
      </Section>

      <Section id="links" profile={profile} className="relative mt-9">
        <div className="flex flex-col" style={{ gap: "calc(0.625rem * var(--t-space, 1))" }}>
          {primary && (
            <LinkA link={primary} profile={profile} className="t-btn t-btn-center t-fill">
              <LinkIcon kind={primary.kind} className="t-ico size-[1.15em]" />
              {primary.label || linkKindLabel[primary.kind]}
            </LinkA>
          )}
          {personal && <SaveContact profile={profile} className="t-surface" />}
          {rest.map((link) => (
            <LinkA key={link.id} link={link} profile={profile} className="t-surface t-card-r group flex items-center gap-3.5 p-3 transition-transform active:scale-[0.98]">
              <span className="t-ico grid size-11 shrink-0 place-items-center rounded-xl bg-(--t-accent)/15 text-(--t-accent)">
                <LinkIcon kind={link.kind} className="size-5" />
              </span>
              <span className="t-label min-w-0 flex-1">
                <span className="block truncate text-[0.9375rem] font-semibold">{link.label || linkKindLabel[link.kind]}</span>
                <span className="block truncate text-xs text-(--t-muted)">{linkKindLabel[link.kind]}</span>
              </span>
              <ChevronRight className="t-arrow size-5 shrink-0 text-(--t-muted) transition-transform group-hover:translate-x-0.5" />
            </LinkA>
          ))}
        </div>
      </Section>

      <About profile={profile} defaultAlign="left" defaultTone="card" className="relative mt-8" />
      <RatingSection profile={profile} className="relative mt-8" />
    </m.div>
  );
}
