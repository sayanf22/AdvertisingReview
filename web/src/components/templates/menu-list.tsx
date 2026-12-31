"use client";

import { m } from "motion/react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import type { Profile } from "@/lib/types";
import { About, Avatar, LinkA, Section, sec, stagger } from "./parts";
import { RatingSection } from "./rating-block";
import { CategoryChips, DishThumb, MenuPages, VegMark, useMenuNav } from "./menu-parts";

/** View-only restaurant menu: uploaded menu pages, or a clean dish list. */
export function MenuListTemplate({ profile }: { profile: Profile }) {
  const menu = profile.menu ?? [];
  const nav = useMenuNav(menu);
  const centre = sec(profile, "header").align !== "left";
  const pages = (profile.menuMode ?? "pages") === "pages";

  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="flex min-h-full flex-col px-5 pt-16 pb-10">
      <Section id="header" profile={profile} as="header" className={cn("flex flex-col", centre ? "items-center text-center" : "items-start")}>
        <Avatar profile={profile} base={5} className="ring-2 ring-(--t-accent)" textClassName="text-xl" />
        <h1 className="t-h1 mt-4 [--t-h1:1.75rem]">{profile.name || "Restaurant"}</h1>
        {profile.category && <p className="mt-1 text-[0.9375rem] font-medium text-(--t-muted)">{profile.category}</p>}
        <span className="mt-4 inline-flex items-center gap-2 text-[11px] font-bold tracking-[0.2em] text-(--t-accent) uppercase">
          <span className="h-px w-6 bg-current" /> {profile.tagline || "Menu"} <span className="h-px w-6 bg-current" />
        </span>
      </Section>

      <Section id="menu" profile={profile} className="mt-6">
        {pages ? (
          <MenuPages profile={profile} />
        ) : (
          <>
            <CategoryChips profile={profile} active={nav.active} jump={nav.jump} />
            <div className="mt-3 space-y-8">
              {menu.map((cat, ci) => (
                <div key={cat.id} ref={nav.bind(cat.id)} className="scroll-mt-16">
                  <div className="flex items-baseline justify-between gap-3 border-b-2 border-(--t-accent) pb-2">
                    <h2 className="min-w-0 truncate text-lg font-bold">{cat.title}</h2>
                    <span className="shrink-0 text-xs font-semibold text-(--t-muted)">{cat.items.length} items</span>
                  </div>
                  <ul className="mt-1 divide-y divide-(--t-line)">
                    {cat.items.map((it, i) => (
                      <li key={it.id} className="flex items-center gap-3 py-3">
                        {it.img && <DishThumb src={it.img} name={it.name} index={ci + i} size="sm" />}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <VegMark veg={it.veg} />
                            <span className="min-w-0 truncate text-[0.9375rem] font-semibold">{it.name || "Dish"}</span>
                            {it.price && (
                              <>
                                <span className="mx-1 h-0 min-w-4 flex-1 translate-y-1 border-b border-dotted border-(--t-muted)/60" />
                                <span className="shrink-0 text-[0.9375rem] font-bold tabular-nums">{it.price}</span>
                              </>
                            )}
                          </div>
                          {it.desc && <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-(--t-muted)">{it.desc}</p>}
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

      <About profile={profile} title="" defaultTone="card" defaultAlign="center" className="mt-8" />

      <Section id="links" profile={profile} className="mt-5">
        <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${Math.min(profile.links.length, 3) || 1}, minmax(0,1fr))` }}>
          {profile.links.map((l, i) => (
            <LinkA key={l.id} link={l} profile={profile} className={cn("t-card-r flex flex-col items-center gap-1.5 px-2 py-3.5 text-center", i === 0 ? "t-fill" : "t-surface")}>
              <LinkIcon kind={l.kind} className="t-ico size-5" />
              <span className="w-full truncate text-xs font-semibold">{l.label || linkKindLabel[l.kind]}</span>
            </LinkA>
          ))}
        </div>
      </Section>
      <RatingSection profile={profile} className="mt-5" />
    </m.div>
  );
}
