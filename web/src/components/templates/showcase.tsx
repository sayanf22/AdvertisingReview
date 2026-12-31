"use client";

import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { About, Avatar, LinkA, PhotoSlot, Section, ease, sec, stagger } from "./parts";
import { RatingSection } from "./rating-block";

const SLIDE_MS = 4500;

/** Photos up front, quick actions below. */
export function ShowcaseTemplate({ profile }: { profile: Profile }) {
  const slides = profile.gallery.length ? profile.gallery : [{ id: "g0", label: "Photo" }];
  const [[index, dir], setState] = useState<[number, number]>([0, 1]);
  const go = (d: number) => setState(([i]) => [(i + d + slides.length) % slides.length, d]);

  const actions = profile.links.filter((l) => l.kind !== "reviews").slice(0, 8);
  const reviews = profile.links.find((l) => l.kind === "reviews");
  const cols = actions.length <= 3 ? actions.length : 4;
  const centre = sec(profile, "header").align === "center";

  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="flex min-h-full flex-col px-5 pt-16 pb-10">
      <Section id="header" profile={profile} as="header" className={cn("flex items-center gap-3.5", centre && "flex-col text-center")}>
        <Avatar profile={profile} base={centre ? 5 : 3.5} textClassName="text-lg" />
        <div className="min-w-0 flex-1">
          <h1 className="t-h1 truncate [--t-h1:1.375rem]">{profile.name || "Your business"}</h1>
          {profile.category && <p className="mt-0.5 truncate text-sm font-medium text-(--t-muted)">{profile.category}</p>}
        </div>
      </Section>

      <Section id="gallery" profile={profile} className="mt-6">
        <div className="t-card-r relative aspect-[4/3] overflow-hidden ring-1 ring-(--t-line)">
          <AnimatePresence initial={false} custom={dir} mode="popLayout">
            <m.div
              key={index}
              custom={dir}
              variants={{
                enter: (d: number) => ({ x: `${d * 100}%`, opacity: 0.5 }),
                center: { x: 0, opacity: 1, scale: 1 },
                exit: (d: number) => ({ x: `${d * -30}%`, opacity: 0, scale: 0.95 }),
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.6, ease }}
              className="absolute inset-0"
            >
              <PhotoSlot label={slides[index]?.label} src={slides[index]?.src} index={index} loading="eager" />
            </m.div>
          </AnimatePresence>
          {slides.length > 1 && (
            <>
              <button type="button" aria-label="Previous photo" onClick={() => go(-1)} className="absolute top-1/2 left-3 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-(--t-bg) text-(--t-fg) shadow-sm">
                <ChevronLeft className="size-5" />
              </button>
              <button type="button" aria-label="Next photo" onClick={() => go(1)} className="absolute top-1/2 right-3 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-(--t-bg) text-(--t-fg) shadow-sm">
                <ChevronRight className="size-5" />
              </button>
            </>
          )}
        </div>
        {slides.length > 1 && (
          <div className="mt-4 flex justify-center gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Show photo ${i + 1}`}
                onClick={() => setState(([cur]) => [i, i >= cur ? 1 : -1])}
                className={cn("relative h-1.5 overflow-hidden rounded-full bg-(--t-line) transition-all duration-500", i === index ? "w-8" : "w-1.5")}
              >
                {i === index && (
                  <span
                    key={index}
                    className="progress-fill absolute inset-0 rounded-full bg-(--t-fg)"
                    style={{ "--step-duration": `${SLIDE_MS}ms` } as React.CSSProperties}
                    onAnimationEnd={() => go(1)}
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </Section>

      <Section id="links" profile={profile} className="mt-7">
        {actions.length > 0 && (
          <div className="grid gap-x-3 gap-y-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {actions.map((link, i) => (
              <LinkA key={link.id} link={link} profile={profile} className="group flex min-w-0 flex-col items-center gap-2">
                <span className={cn("t-btn-r grid aspect-square w-full max-w-16 place-items-center transition-transform group-active:scale-95", i === 0 ? "t-fill" : "t-surface")}>
                  <LinkIcon kind={link.kind} className="size-[1.35rem]" />
                </span>
                <span className="w-full truncate text-center text-xs font-semibold">{link.label || linkKindLabel[link.kind]}</span>
              </LinkA>
            ))}
          </div>
        )}
        {reviews && (
          <LinkA link={reviews} profile={profile} className="t-surface t-card-r mt-6 block p-5 text-center">
            <span className="flex justify-center gap-1.5">
              {Array.from({ length: 5 }).map((_, i) => (
                <m.span key={i} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.4 + i * 0.07, type: "spring", stiffness: 380, damping: 16 }}>
                  <Star className="size-6 fill-current" />
                </m.span>
              ))}
            </span>
            <span className="mt-2.5 block text-sm font-semibold">{reviews.label}</span>
          </LinkA>
        )}
      </Section>

      <About profile={profile} defaultAlign="center" defaultTone="plain" title="" className="mt-7" />
      <RatingSection profile={profile} className="mt-7" />
    </m.div>
  );
}
