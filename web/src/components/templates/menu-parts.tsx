"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { MenuCategory, Profile } from "@/lib/types";

/** Standard Indian veg / non-veg mark. */
export function VegMark({ veg }: { veg?: boolean }) {
  if (veg === undefined) return null;
  const c = veg ? "#16a34a" : "#b91c1c";
  return (
    <span aria-label={veg ? "Veg" : "Non-veg"} className="grid size-4 shrink-0 place-items-center rounded-[3px] border-[1.5px] bg-white" style={{ borderColor: c }}>
      <span className="size-2 rounded-full" style={{ background: c }} />
    </span>
  );
}

/** Sticky category chips that jump to each menu category. */
export function useMenuNav(menu: MenuCategory[]) {
  const refs = useRef<Record<string, HTMLElement | null>>({});
  const [active, setActive] = useState(menu[0]?.id);
  const jump = (id: string) => {
    setActive(id);
    refs.current[id]?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const bind = (id: string) => (el: HTMLElement | null) => {
    refs.current[id] = el;
  };
  return { active, jump, bind };
}

export function CategoryChips({ profile, active, jump }: { profile: Profile; active?: string; jump: (id: string) => void }) {
  const menu = profile.menu ?? [];
  if (menu.length < 2) return null;
  return (
    <div className="no-scrollbar sticky top-0 z-20 -mx-5 flex gap-2 overflow-x-auto bg-(--t-bg)/92 px-5 py-3 backdrop-blur">
      {menu.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => jump(c.id)}
          className={cn(
            "t-btn-r shrink-0 px-4 py-2 text-[13px] font-semibold transition-colors",
            active === c.id ? "t-fill" : "t-surface",
          )}
        >
          {c.title}
        </button>
      ))}
    </div>
  );
}
