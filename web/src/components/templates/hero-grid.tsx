"use client";

import { ArrowUpRight } from "lucide-react";
import { m } from "motion/react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { About, LinkA, SaveContact, Section, ease, sec, stagger } from "./parts";
import { RatingSection } from "./rating-block";

/** Bold hero card, tap-ready tiles, sticky main action. */
export function HeroGridTemplate({ profile }: { profile: Profile }) {
  const [primary, ...rest] = profile.links;
  const left = sec(profile, "header").align === "left";
  const one = sec(profile, "links").columns === 1;
  const personal = profile.kind === "personal";

  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="flex min-h-full flex-col px-4 pt-4 pb-5">
      <Section id="header" profile={profile} as="header">
        <div className="t-card-r relative overflow-hidden bg-(--t-accent) px-6 pt-20 pb-8 text-(--t-on-accent)">
          <m.span
            aria-hidden
            className="absolute -top-16 -right-10 size-56 rounded-full bg-current opacity-[0.08]"
            animate={{ scale: [1, 1.08, 1] }}
            transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
          />
          <span aria-hidden className="absolute -bottom-20 -left-12 size-48 rounded-full bg-current opacity-[0.05]" />
          <div className={cn("relative flex flex-col", left ? "items-start text-left" : "items-center text-center")}>
            <m.span
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.7, ease, delay: 0.1 }}
              className="t-avatar grid place-items-center overflow-hidden bg-current/12 text-2xl font-bold ring-4 ring-current/15"
              style={{ "--t-av-base": "5rem" } as React.CSSProperties}
            >
              {profile.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={profile.logoUrl} alt={`${profile.name} logo`} decoding="async" className="size-full object-cover" />
              ) : (
                profile.initials || "··"
              )}
            </m.span>
            <h1 className="t-h1 mt-5 [--t-h1:1.75rem]">{profile.name || "Your name"}</h1>
            <p className="mt-1 text-[0.9375rem] font-medium opacity-80">{profile.tagline || profile.category}</p>
          </div>
        </div>
      </Section>

      {personal && (
        <div className="mt-3">
          <SaveContact profile={profile} className="t-surface" />
        </div>
      )}

      <Section id="links" profile={profile} className="mt-3">
        <div className={cn("grid gap-3", one ? "grid-cols-1" : "grid-cols-2")}>
          {rest.map((link) => (
            <LinkA
              key={link.id}
              link={link}
              profile={profile}
              className={cn(
                "t-surface t-card-r group flex transition-transform active:scale-[0.98]",
                one ? "items-center gap-4 p-4" : "h-[7.5rem] flex-col justify-between p-4",
              )}
            >
              <span className="flex items-start justify-between">
                <span className="t-ico grid size-11 place-items-center rounded-full bg-current/8">
                  <LinkIcon kind={link.kind} className="size-5" />
                </span>
                {!one && <ArrowUpRight className="size-4 opacity-50 transition-opacity group-hover:opacity-100" />}
              </span>
              <span className="truncate text-left text-[0.9375rem] font-semibold">{link.label || linkKindLabel[link.kind]}</span>
            </LinkA>
          ))}
        </div>
      </Section>

      <About profile={profile} defaultAlign="left" defaultTone="card" className="mt-3" />
      <RatingSection profile={profile} className="mt-3" />

      <div className="mt-auto pt-5">
        {primary && !sec(profile, "links").hidden && (
          <LinkA
            link={primary}
            profile={profile}
            className="t-btn t-btn-center t-fill sticky bottom-4 shadow-[0_14px_30px_-12px_rgb(0_0_0/0.45)]"
          >
            <LinkIcon kind={primary.kind} className="size-[1.15em]" />
            {primary.label || linkKindLabel[primary.kind]}
          </LinkA>
        )}
      </div>
    </m.div>
  );
}
