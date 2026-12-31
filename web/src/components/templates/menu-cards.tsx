"use client";

import { m } from "motion/react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { About, LinkA, PhotoSlot, Section, sec, stagger } from "./parts";
import { RatingSection } from "./rating-block";
import { CategoryChips, MenuPages, VegMark, useMenuNav } from "./menu-parts";

/** View-only restaurant menu: colour header, then menu pages or dish cards. */
export function MenuCardsTemplate({ profile }: { profile: Profile }) {
  const menu = profile.menu ?? [];
  const nav = useMenuNav(menu);
  const centre = sec(profile, "header").align === "center";
  const pages = (profile.menuMode ?? "pages") === "pages";
  const count = pages ? (profile.menuPages?.length ?? 0) : menu.reduce((n, c) => n + c.items.length, 0);

  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="flex min-h-full flex-col px-4 pt-4 pb-10">
      <Section id="header" profile={profile} as="header">
        <div className={cn("t-card-r relative overflow-hidden bg-(--t-accent) px-6 pt-16 pb-7 text-(--t-on-accent)", centre && "text-center")}>
          <span aria-hidden className="absolute -top-10 -right-8 size-40 rounded-full bg-current opacity-10" />
          <span aria-hidden className="absolute top-16 -right-16 size-32 rounded-full bg-current opacity-[0.06]" />
          <p className="relative text-[11px] font-bold tracking-[0.2em] uppercase opacity-80">{profile.tagline || "Menu"}</p>
          <h1 className="t-h1 relative mt-2 [--t-h1:1.75rem] break-words">{profile.name || "Restaurant"}</h1>
          <p className="relative mt-1 text-[0.9375rem] font-medium opacity-85">
            {profile.category}
            {count > 0 && `${profile.category ? " · " : ""}${count} ${pages ? (count === 1 ? "page" : "pages") : count === 1 ? "dish" : "dishes"}`}
          </p>
        </div>
      </Section>

      <Section id="menu" profile={profile} className="mt-4 px-1">
        {pages ? (
          <MenuPages profile={profile} />
        ) : (
          <>
            <CategoryChips profile={profile} active={nav.active} jump={nav.jump} />
            <div className="mt-2 space-y-7">
              {menu.map((cat, ci) => (
                <div key={cat.id} ref={nav.bind(cat.id)} className="scroll-mt-16">
                  <h2 className="truncate text-lg font-bold">{cat.title}</h2>
                  <ul className="mt-3 grid grid-cols-2 gap-3">
                    {cat.items.map((it, i) => (
                      <li key={it.id} className="t-surface t-card-r flex min-w-0 flex-col overflow-hidden">
                        <span className="block aspect-square w-full overflow-hidden">
                          <PhotoSlot src={it.img} label={it.name} index={ci + i} small sizes="(min-width: 28rem) 13rem, 50vw" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
                          <div className="flex items-start gap-1.5">
                            <span className="line-clamp-2 min-w-0 flex-1 text-[0.875rem] leading-snug font-semibold">{it.name || "Dish"}</span>
                            <VegMark veg={it.veg} />
                          </div>
                          {it.price && <span className="mt-auto text-[0.875rem] font-extrabold text-(--t-accent) tabular-nums">{it.price}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </>
        )}
      </Section>

      <About profile={profile} title="" defaultTone="plain" defaultAlign="center" className="mt-8 px-1" />

      <Section id="links" profile={profile} className="mt-5 px-1">
        <div className="flex flex-col gap-2.5">
          {profile.links.map((l, i) => (
            <LinkA key={l.id} link={l} profile={profile} className={cn("t-btn t-btn-center", i === 0 ? "t-fill" : "t-surface")}>
              <LinkIcon kind={l.kind} className="t-ico size-[1.1em]" />
              {l.label || linkKindLabel[l.kind]}
            </LinkA>
          ))}
        </div>
      </Section>
      <RatingSection profile={profile} className="mt-5 px-1" />
    </m.div>
  );
}
