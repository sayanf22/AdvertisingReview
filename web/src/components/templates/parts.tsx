"use client";

import { ArrowUpRight, ImageIcon, UserPlus } from "lucide-react";
import { m } from "motion/react";
import { createContext, useContext } from "react";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { track } from "@/lib/analytics-track";
import { cn } from "@/lib/cn";
import { linkHref } from "@/lib/link-href";
import { dishSrcSet } from "@/lib/media-src";
import type { Profile, ProfileLink, SectionId, SectionSettings } from "@/lib/types";
import { SectionIcon } from "./section-icons";

export const ease = [0.22, 1, 0.36, 1] as const;

export const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.06 } },
};

export const rise = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease } },
};

/* ---------- Edit mode (tap a section in the preview) ---------- */

type EditState = { editing: boolean; selected?: SectionId; select: (id: SectionId) => void };
export const EditContext = createContext<EditState>({ editing: false, select: () => {} });

export const sectionLabels: Record<SectionId, string> = {
  header: "Header",
  about: "About",
  links: "Buttons",
  gallery: "Photos",
  menu: "Menu",
  vehicle: "Alerts",
  reviews: "Star rating",
};

export function sec(profile: Profile, id: SectionId): SectionSettings {
  return profile.sections?.[id] ?? {};
}

/**
 * Wraps a template section: hides it when switched off and makes it selectable in the editor. `hidden`
 * overrides the section setting (the star rating block is switched by `profile.reviews.enabled`).
 */
export function Section({
  id,
  profile,
  className,
  children,
  as = "section",
  hidden: hiddenOverride,
}: {
  id: SectionId;
  profile: Profile;
  className?: string;
  children: React.ReactNode;
  as?: "section" | "div" | "header";
  hidden?: boolean;
}) {
  const { editing, selected, select } = useContext(EditContext);
  const hidden = hiddenOverride ?? sec(profile, id).hidden;
  if (hidden && !editing) return null;
  const Tag = m[as] as typeof m.div;

  if (!editing) {
    return (
      <Tag variants={rise} className={cn("t-sec", className)}>
        {children}
      </Tag>
    );
  }

  const on = selected === id;
  return (
    <Tag
      variants={rise}
      data-section={id}
      onClickCapture={(e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        select(id);
      }}
      className={cn(
        "t-sec group/sec relative cursor-pointer rounded-[14px] outline-offset-[6px] transition-[outline-color,opacity]",
        on ? "outline-[2.5px] outline-[#2563eb] outline-solid" : "outline-2 outline-transparent outline-dashed hover:outline-[#2563eb]/70",
        hidden && "opacity-35",
        className,
      )}
    >
      {children}
      <span
        className={cn(
          "pointer-events-none absolute -top-3 left-2 z-30 inline-flex items-center gap-1.5 rounded-full bg-[#2563eb] px-2.5 py-1 text-[11px] font-semibold text-white shadow transition-opacity",
          on ? "opacity-100" : "opacity-0 group-hover/sec:opacity-100",
        )}
      >
        <SectionIcon id={id} className="size-3" /> {sectionLabels[id]}
        {hidden && " · hidden"}
      </span>
    </Tag>
  );
}

/* ---------- Shared pieces ---------- */

/** Logo or photo. `base` is the size in rem before the Logo size slider. */
export function Avatar({ profile, base, className, textClassName }: { profile: Profile; base: number; className?: string; textClassName?: string }) {
  return (
    <span
      className={cn(
        "t-avatar relative grid shrink-0 place-items-center overflow-hidden bg-(--t-card) font-bold text-(--t-fg) ring-1 ring-(--t-line)",
        className,
      )}
      style={{ "--t-av-base": `${base}rem` } as React.CSSProperties}
    >
      {profile.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={profile.logoUrl} alt={`${profile.name} logo`} decoding="async" className="size-full object-cover" />
      ) : (
        <span className={textClassName}>{profile.initials || "··"}</span>
      )}
    </span>
  );
}

/** Moved to src/lib/link-href.ts (shared with the server's /go redirect); re-exported for existing imports. */
export { linkHref };

/**
 * True only on the live page (/p/{slug}), where clicks and alerts are real. Previews in the editor,
 * onboarding and the landing page keep links pointing straight at their targets and send nothing.
 */
export const LiveContext = createContext(false);

export function LinkA({
  link,
  profile,
  className,
  children,
  style,
}: {
  link: ProfileLink;
  profile: Profile;
  className?: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  const live = useContext(LiveContext);
  const href = linkHref(link);
  const external = href.startsWith("http");
  // On the live page, web links go through the counted server redirect /go/{slug}/{linkId} (the
  // target is read from the published page, never from the URL); phone and email links can't be
  // redirected, so they send an approximate click beacon.
  const counted = live && external;
  return (
    <a
      href={counted ? `/go/${encodeURIComponent(profile.slug)}/${encodeURIComponent(link.id)}` : href}
      style={style}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      onClick={live && !external ? () => track({ type: "click", slug: profile.slug, linkId: link.id, kind: link.kind }) : undefined}
      className={className}
    >
      {children}
    </a>
  );
}

/** Stacked or two-column buttons. The first button is the main one. */
export function LinkStack({ profile, links = profile.links }: { profile: Profile; links?: ProfileLink[] }) {
  const two = sec(profile, "links").columns === 2;
  if (two) {
    return (
      <div className="grid grid-cols-2" style={{ gap: "calc(0.75rem * var(--t-space, 1))" }}>
        {links.map((link, i) => (
          <LinkA
            key={link.id}
            link={link}
            profile={profile}
            className={cn("t-card-r flex min-h-28 flex-col items-start justify-between gap-3 p-4 transition-transform active:scale-[0.98]", i === 0 ? "t-fill" : "t-surface")}
          >
            <span className="t-chip" style={{ "--t-chip": "40px" } as React.CSSProperties}>
              <LinkIcon kind={link.kind} className="size-5" />
            </span>
            <span className="line-clamp-2 w-full text-left text-[0.9375rem] leading-snug font-semibold">{link.label || linkKindLabel[link.kind]}</span>
          </LinkA>
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-col" style={{ gap: "calc(0.75rem * var(--t-space, 1))" }}>
      {links.map((link, i) => (
        <LinkA key={link.id} link={link} profile={profile} className={cn("t-btn group w-full text-left", i === 0 ? "t-fill" : "t-surface")}>
          <span className="t-chip">
            <LinkIcon kind={link.kind} className="size-[1.1em]" />
          </span>
          <span className="t-label min-w-0 flex-1 truncate">{link.label || linkKindLabel[link.kind]}</span>
          <ArrowUpRight className="t-arrow size-[1.1em] shrink-0 opacity-70 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </LinkA>
      ))}
    </div>
  );
}

/** About text with per-section alignment and tone. */
export function About({
  profile,
  title = "About",
  defaultAlign = "left",
  defaultTone = "card",
  className,
}: {
  profile: Profile;
  title?: string;
  defaultAlign?: "left" | "center";
  defaultTone?: "plain" | "card" | "accent";
  className?: string;
}) {
  const s = sec(profile, "about");
  const align = s.align ?? defaultAlign;
  const tone = s.tone ?? defaultTone;
  if (!profile.about) return null;
  return (
    <Section id="about" profile={profile} className={className}>
      <div
        className={cn(
          align === "center" ? "text-center" : "text-left",
          tone === "card" && "t-card-r bg-(--t-card) p-5",
          tone === "accent" && "t-card-r bg-(--t-accent) p-5 text-(--t-on-accent)",
        )}
      >
        {title && <p className="text-[0.8125rem] font-bold">{title}</p>}
        <p className={cn("text-[0.9375rem] leading-relaxed", title && "mt-1.5", tone === "accent" ? "opacity-85" : "text-(--t-muted)")}>{profile.about}</p>
      </div>
    </Section>
  );
}

const patterns = [
  (
    <svg key="a" viewBox="0 0 120 90" className="size-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <circle cx="96" cy="18" r="34" fill="currentColor" opacity="0.07" />
      <circle cx="18" cy="84" r="42" fill="currentColor" opacity="0.05" />
    </svg>
  ),
  (
    <svg key="b" viewBox="0 0 120 90" className="size-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {Array.from({ length: 9 }).map((_, i) => (
        <rect key={i} x={i * 16 - 10} y="-10" width="7" height="110" fill="currentColor" opacity="0.045" transform="skewX(-18)" />
      ))}
    </svg>
  ),
  (
    <svg key="c" viewBox="0 0 120 90" className="size-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {[52, 40, 28, 16].map((r) => (
        <circle key={r} cx="60" cy="45" r={r} fill="none" stroke="currentColor" opacity="0.09" />
      ))}
    </svg>
  ),
];

/**
 * A photo, or a neutral placeholder until one is uploaded. With `sizes`, an uploaded dish photo also offers
 * its 320 px copy through srcset (src/lib/media-src.ts). Lazy by default; pass `loading="eager"` above the fold.
 */
export function PhotoSlot({
  label,
  index,
  src,
  className,
  small,
  sizes,
  loading = "lazy",
}: {
  label?: string;
  index: number;
  src?: string;
  className?: string;
  small?: boolean;
  sizes?: string;
  loading?: "lazy" | "eager";
}) {
  if (src) {
    const srcSet = sizes ? dishSrcSet(src) : undefined;
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        srcSet={srcSet}
        sizes={srcSet ? sizes : undefined}
        loading={loading}
        decoding="async"
        alt={label ?? ""}
        className={cn("size-full object-cover", className)}
      />
    );
  }
  return (
    <div className={cn("relative size-full overflow-hidden bg-(--t-card) text-(--t-fg)", className)}>
      <div className="absolute inset-0">{patterns[index % patterns.length]}</div>
      <div className="relative flex size-full flex-col items-center justify-center gap-2">
        <span className={cn("grid place-items-center rounded-full bg-(--t-bg) ring-1 ring-(--t-line)", small ? "size-8" : "size-12")}>
          <ImageIcon className={small ? "size-4" : "size-5"} strokeWidth={1.75} />
        </span>
        {label && !small && <span className="text-[0.8125rem] font-semibold">{label}</span>}
      </div>
    </div>
  );
}

/** Downloads a vCard so visitors can save a personal contact. */
export function SaveContact({ profile, className }: { profile: Profile; className?: string }) {
  const save = () => {
    const phone = profile.links.find((l) => l.kind === "phone" || l.kind === "whatsapp")?.url ?? "";
    const email = profile.links.find((l) => l.kind === "email")?.url ?? "";
    const web = profile.links.find((l) => l.kind === "website")?.url ?? "";
    const esc = (v: string) => v.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/[\r\n]+/g, " ");
    const card = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `FN:${esc(profile.name)}`,
      profile.category && `TITLE:${esc(profile.category)}`,
      phone && phone !== "#" && `TEL;TYPE=CELL:${esc(phone)}`,
      email && email !== "#" && `EMAIL:${esc(email)}`,
      web && web !== "#" && `URL:${esc(web)}`,
      "END:VCARD",
    ]
      .filter(Boolean)
      .join("\r\n");
    const url = URL.createObjectURL(new Blob([card], { type: "text/vcard" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(profile.name || "contact").replace(/[^\w\s-]/g, "")}.vcf`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <button type="button" onClick={save} className={cn("t-btn t-btn-center t-fill w-full", className)}>
      <UserPlus className="t-ico size-[1.1em]" /> Save contact
    </button>
  );
}

/** Soft accent glow behind the top of a page. */
export function TopGlow({ strength = 16 }: { strength?: number }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 h-80"
      style={{ background: `radial-gradient(70% 60% at 50% 0%, color-mix(in oklab, var(--t-accent) ${strength}%, transparent), transparent)` }}
    />
  );
}
