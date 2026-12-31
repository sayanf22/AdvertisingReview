"use client";

import { m } from "motion/react";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { About, Avatar, LinkStack, SaveContact, Section, TopGlow, sec, stagger } from "./parts";
import { RatingSection } from "./rating-block";

/** Logo first, buttons stacked. Business and personal pages. */
export function CentredTemplate({ profile }: { profile: Profile }) {
  const left = sec(profile, "header").align === "left";
  const personal = profile.kind === "personal";

  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="relative flex min-h-full flex-col px-6 pt-20 pb-10">
      <TopGlow />
      <Section id="header" profile={profile} as="header" className={cn("relative flex flex-col", left ? "items-start text-left" : "items-center text-center")}>
        <span className="t-avatar grid place-items-center border-[1.5px] border-dashed border-(--t-accent)/50 p-2" style={{ "--t-av-base": "7.5rem" } as React.CSSProperties}>
          <Avatar profile={profile} base={6.25} className="shadow-[0_12px_30px_-14px_rgb(0_0_0/0.35)]" textClassName="text-3xl" />
        </span>
        <h1 className="t-h1 mt-6 [--t-h1:1.75rem]">{profile.name || "Your name"}</h1>
        {profile.category && <p className="mt-1 text-[0.9375rem] font-medium text-(--t-muted)">{profile.category}</p>}
        {personal && profile.tagline && <p className="mt-3 max-w-[19rem] text-[0.9375rem] leading-relaxed">{profile.tagline}</p>}
      </Section>

      {personal && (
        <m.div variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }} className="relative mt-7">
          <SaveContact profile={profile} />
        </m.div>
      )}

      <About profile={profile} defaultAlign={left ? "left" : "center"} defaultTone="plain" title="" className="relative mt-6" />

      <Section id="links" profile={profile} className="relative mt-8">
        <LinkStack profile={profile} />
      </Section>
      <RatingSection profile={profile} className="relative mt-8" />
    </m.div>
  );
}
