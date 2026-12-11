"use client";

import { ImageIcon, X, ZoomIn } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useContext, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { MenuCategory, Profile } from "@/lib/types";
import { EditContext, PhotoSlot } from "./parts";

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
export function useMenuNav(menu: { id: string }[]) {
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

export function Chips({ items, active, jump }: { items: { id: string; title: string }[]; active?: string; jump: (id: string) => void }) {
  if (items.length < 2) return null;
  return (
    <div className="no-scrollbar sticky top-0 z-20 -mx-5 flex gap-2 overflow-x-auto bg-(--t-bg)/92 px-5 py-3 backdrop-blur">
      {items.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => jump(c.id)}
          className={cn("t-btn-r shrink-0 px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors", active === c.id ? "t-fill" : "t-surface")}
        >
          {c.title}
        </button>
      ))}
    </div>
  );
}

export function CategoryChips({ profile, active, jump }: { profile: Profile; active?: string; jump: (id: string) => void }) {
  return <Chips items={(profile.menu ?? []).map((c) => ({ id: c.id, title: c.title }))} active={active} jump={jump} />;
}

/** Uploaded photos of the printed menu, shown page by page. Tap a page to zoom. */
export function MenuPages({ profile }: { profile: Profile }) {
  const pages = profile.menuPages ?? [];
  const nav = useMenuNav(pages);
  const { editing } = useContext(EditContext);
  const [zoom, setZoom] = useState<number | null>(null);

  if (pages.length === 0) {
    return (
      <div className="t-card-r flex flex-col items-center gap-3 border-2 border-dashed border-(--t-line) px-6 py-12 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-(--t-card)">
          <ImageIcon className="size-5" />
        </span>
        <p className="text-[0.9375rem] font-semibold">Menu photos appear here</p>
        <p className="text-[13px] text-(--t-muted)">Add each page of your menu in the editor.</p>
      </div>
    );
  }

  return (
    <div>
      <Chips items={pages.map((p, i) => ({ id: p.id, title: p.label || `Page ${i + 1}` }))} active={nav.active} jump={nav.jump} />
      <div className="mt-3 space-y-4">
        {pages.map((p, i) => (
          <figure key={p.id} ref={nav.bind(p.id)} className="scroll-mt-16">
            <button
              type="button"
              onClick={() => !editing && p.src && setZoom(i)}
              className="t-card-r group relative block w-full overflow-hidden ring-1 ring-(--t-line)"
              aria-label={`Open ${p.label || `page ${i + 1}`}`}
            >
              {p.src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.src} alt={p.label || `Menu page ${i + 1}`} className="block h-auto w-full" />
              ) : (
                <div className="aspect-[3/4] w-full">
                  <PhotoSlot label={p.label || `Page ${i + 1}`} index={i} />
                </div>
              )}
              {p.src && (
                <span className="absolute right-3 bottom-3 grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur">
                  <ZoomIn className="size-4" />
                </span>
              )}
            </button>
            <figcaption className="mt-2 flex justify-between text-xs font-semibold text-(--t-muted)">
              <span>{p.label || `Page ${i + 1}`}</span>
              <span className="tabular-nums">
                {i + 1} / {pages.length}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>

      <AnimatePresence>
        {zoom !== null && pages[zoom]?.src && (
          <m.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col bg-black/92"
            onClick={() => setZoom(null)}
            role="dialog"
            aria-modal="true"
            aria-label="Menu page"
          >
            <div className="flex items-center justify-between p-4 text-white">
              <span className="text-sm font-semibold">{pages[zoom]!.label || `Page ${zoom + 1}`}</span>
              <button type="button" aria-label="Close" className="grid size-10 place-items-center rounded-full bg-white/15">
                <X className="size-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-3" onClick={(e) => e.stopPropagation()}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pages[zoom]!.src} alt="" className="mx-auto h-auto w-full max-w-3xl rounded-lg" />
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Square dish photo or placeholder, fixed size so text beside it never gets pushed off screen. */
export function DishThumb({ src, name, index, size = "md" }: { src?: string; name: string; index: number; size?: "sm" | "md" }) {
  return (
    <span className={cn("t-card-r block shrink-0 overflow-hidden", size === "sm" ? "size-14" : "size-20")}>
      <PhotoSlot src={src} label={name} index={index} small />
    </span>
  );
}

export type { MenuCategory };
