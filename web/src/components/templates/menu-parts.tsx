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
    // Example pages until the owner uploads their own menu photos.
    return (
      <div className="space-y-4">
        <div className="t-card-r flex items-center gap-3 bg-(--t-card) px-4 py-3">
          <ImageIcon className="size-4 shrink-0" />
          <p className="text-[13px] font-semibold">Example menu. Upload your menu photos to replace it.</p>
        </div>
        {["Starters", "Mains"].map((label, i) => (
          <figure key={label}>
            <div className="t-card-r relative overflow-hidden ring-1 ring-(--t-line)">
              <ExampleMenuPage title={label} index={i} />
              <span className="absolute top-3 left-3 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-bold tracking-wide text-white uppercase">Example</span>
            </div>
            <figcaption className="mt-2 flex justify-between text-xs font-semibold text-(--t-muted)">
              <span>{label}</span>
              <span>{i + 1} / 2</span>
            </figcaption>
          </figure>
        ))}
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
                <img
                  src={p.src}
                  alt={p.label || `Menu page ${i + 1}`}
                  loading={i === 0 ? "eager" : "lazy"}
                  fetchPriority={i === 0 ? "high" : undefined}
                  decoding="async"
                  className="block h-auto w-full"
                />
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

const exampleItems = [
  [
    ["Paneer Tikka", "240"],
    ["Veg Spring Roll", "180"],
    ["Chicken 65", "260"],
    ["Hara Bhara Kebab", "210"],
    ["Masala Papad", "60"],
  ],
  [
    ["Dal Makhani", "260"],
    ["Paneer Butter Masala", "290"],
    ["Butter Chicken", "340"],
    ["Veg Biryani", "280"],
    ["Butter Naan", "50"],
  ],
];

/** A drawn sample of a printed menu page, so the layout makes sense before real photos are uploaded. */
function ExampleMenuPage({ title, index }: { title: string; index: number }) {
  return (
    <div className="aspect-[3/4] w-full bg-[#fbf6ec] px-6 py-7 text-[#2b1d12]">
      <p className="text-center text-[11px] font-bold tracking-[0.3em] uppercase opacity-60">Menu</p>
      <p className="mt-1 text-center text-2xl font-extrabold">{title}</p>
      <span className="mx-auto mt-3 block h-0.5 w-10 bg-[#2b1d12]/40" />
      <ul className="mt-6 space-y-3.5">
        {exampleItems[index % 2]!.map(([n, p]) => (
          <li key={n} className="flex items-end gap-2 text-[13px] font-semibold">
            <span>{n}</span>
            <span className="mb-1 h-0 flex-1 border-b border-dotted border-[#2b1d12]/40" />
            <span className="tabular-nums">₹{p}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Square dish photo or placeholder, fixed size so text beside it never gets pushed off screen. */
export function DishThumb({ src, name, index, size = "md" }: { src?: string; name: string; index: number; size?: "sm" | "md" }) {
  return (
    <span className={cn("t-card-r block shrink-0 overflow-hidden", size === "sm" ? "size-14" : "size-20")}>
      <PhotoSlot src={src} label={name} index={index} small sizes={size === "sm" ? "56px" : "80px"} />
    </span>
  );
}

export type { MenuCategory };
