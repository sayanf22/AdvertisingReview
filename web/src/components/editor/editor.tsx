"use client";

import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Eye, EyeOff, MousePointerClick, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useState } from "react";
import { Customizer, PaletteGrid } from "@/components/customizer/customizer";
import { useDashboard } from "@/components/dashboard/dashboard-shell";
import { ProfileView } from "@/components/templates/profile-view";
import { SectionIcon } from "@/components/templates/section-icons";
import { AiMark } from "@/components/ui/ai-mark";
import { Button, ButtonLink } from "@/components/ui/button";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { Qr } from "@/components/ui/qr";
import { cn } from "@/lib/cn";
import { qrUrl } from "@/lib/codes";
import { useDraft } from "@/lib/draft";
import { applyPreset, layoutSections } from "@/lib/templates";
import type { Profile, SectionId } from "@/lib/types";
import { AiPanel } from "./ai-builder";
import { PresetPicker } from "./preset-picker";
import { MenuUploadCard, sectionEditors, useSection } from "./section-editors";

type Tab = "content" | "design" | "ai";

const blurbs: Record<SectionId, string> = {
  header: "Name, logo and title line",
  about: "A short line about you",
  links: "WhatsApp, calls, maps and more",
  gallery: "Photo slides",
  menu: "Menu photos or dishes",
  vehicle: "One-tap messages to the owner",
  reviews: "Customers rate your page",
};

export function Editor() {
  const { account } = useDashboard();
  const { profile, update, ready, changed, publish, flush, saveError, loadError } = useDraft();
  const [tab, setTab] = useState<Tab>("content");
  const [selected, setSelected] = useState<SectionId | undefined>();
  const [editOnPage, setEditOnPage] = useState(true);
  const [preview, setPreview] = useState(false);
  const [published, setPub] = useState<{ slug?: string; error?: string } | null>(null);
  const [publishing, setPublishing] = useState(false);

  const select = (id: SectionId) => {
    setSelected(id);
    setTab("content");
    setPreview(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // The star rating block is for Business and QR Menu pages only.
  const rated = profile.kind === "business" || profile.kind === "menu";
  const sections = layoutSections[profile.template].filter((s) => rated || s.id !== "reviews");
  const tabs: Tab[] = account.kind === "vehicle" ? ["content", "design"] : ["content", "design", "ai"];

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- open the AI tab when linked with #ai
    if (window.location.hash === "#ai" && account.kind !== "vehicle") setTab("ai");
  }, [account.kind]);

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] bg-paper">
      {/* Panel */}
      <div className="w-full lg:max-w-[40rem] lg:border-r lg:border-line xl:max-w-[44rem]">
        <div className="sticky top-16 z-30 flex items-center justify-between gap-3 border-b border-line bg-paper px-4 md:px-8">
          <div className="flex" role="tablist" aria-label="Editor">
            {tabs.map((t) => (
              <button
                key={t}
                role="tab"
                type="button"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn("relative inline-flex items-center gap-1.5 px-3 py-4 text-sm font-semibold capitalize transition-colors sm:px-4", tab === t ? "text-ink" : "text-slate hover:text-ink")}
              >
                {t === "ai" ? (
                  <>
                    <AiMark /> AI
                  </>
                ) : (
                  t
                )}
                <span className={cn("absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-ink transition-transform duration-300", tab === t ? "scale-x-100" : "scale-x-0")} />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2.5">
            {ready && (
              <span className="hidden items-center gap-1.5 text-xs font-semibold text-graphite sm:inline-flex" aria-live="polite" title={saveError || undefined}>
                <span className={cn("size-2 rounded-full", changed ? "bg-steel" : "bg-ink")} />
                {saveError ? "Not saved" : changed ? "Not published yet" : "Live"}
              </span>
            )}
            <Button
              size="sm"
              disabled={!ready || publishing}
              aria-label={changed ? "Publish changes" : "Publish"}
              onClick={async () => {
                setPublishing(true);
                const r = await publish();
                setPublishing(false);
                setPub("error" in r ? { error: r.error } : { slug: r.slug });
              }}
            >
              Publish{changed && <span className="size-1.5 rounded-full bg-paper sm:hidden" aria-hidden />}
            </Button>
          </div>
        </div>

        <div className="px-4 py-7 pb-32 md:px-8 lg:pb-14">
          {loadError && (
            <p className="rounded-2xl bg-mist px-4 py-3 text-sm font-semibold" role="alert">
              {loadError}
            </p>
          )}
          {ready && (
            <AnimatePresence mode="wait">
              {tab === "ai" ? (
                <m.div key="ai" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
                  <AiPanel
                    profile={profile}
                    beforeRun={flush}
                    onApply={(p) => {
                      update(p);
                      setTab("content");
                      setSelected(undefined);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  />
                </m.div>
              ) : tab === "content" ? (
                selected ? (
                  <m.div key={`sec-${selected}`} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ duration: 0.22 }}>
                    <button type="button" onClick={() => setSelected(undefined)} className="mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-graphite hover:text-ink">
                      <ArrowLeft className="size-4" /> All sections
                    </button>
                    <div className="mb-6 flex items-center gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-ink text-paper">
                        <SectionIcon id={selected} className="size-5" />
                      </span>
                      <div>
                        <h2 className="text-xl font-bold">{sections.find((s) => s.id === selected)?.label ?? "Section"}</h2>
                        <p className="text-sm text-slate">{blurbs[selected]}</p>
                      </div>
                    </div>
                    <SectionPanel id={selected} profile={profile} update={update} />
                  </m.div>
                ) : (
                  <m.div key="list" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
                    {profile.kind === "menu" && sections.some((s) => s.id === "menu") && <MenuUploadCard profile={profile} update={update} onOpen={() => setSelected("menu")} />}
                    <div className="mb-5 flex items-center gap-3 rounded-2xl bg-mist px-4 py-3 text-sm font-medium text-graphite">
                      <MousePointerClick className="size-4 shrink-0" />
                      Tap any part of the preview to edit it, or pick a section here.
                    </div>
                    <ul className="space-y-2.5">
                      {sections.map((s) => (
                        <SectionRow key={s.id} id={s.id} label={s.label} profile={profile} update={update} onOpen={() => setSelected(s.id)} />
                      ))}
                    </ul>
                  </m.div>
                )
              ) : (
                <m.div key="design" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }} className="space-y-10">
                  <Block title="Template" line="Four ready designs. Your content stays.">
                    <PresetPicker profile={profile} value={profile.preset} onPick={(p) => update(applyPreset(profile, p))} />
                  </Block>
                  <Block title="Colour palette" line="Tap a palette to apply it.">
                    <PaletteGrid value={profile.style} onChange={(p) => update({ style: { ...profile.style, ...p } })} />
                  </Block>
                  <Block title="Fine-tune" line="Exact colours, button size, corners and motion.">
                    <Customizer value={profile.style} onChange={(p) => update({ style: { ...profile.style, ...p } })} />
                  </Block>
                </m.div>
              )}
            </AnimatePresence>
          )}
        </div>
      </div>

      {/* Preview (desktop) */}
      <aside className="dot-grid sticky top-16 hidden h-[calc(100dvh-4rem)] flex-1 flex-col items-center justify-center gap-4 bg-mist p-6 lg:flex">
        <EditToggle on={editOnPage} setOn={setEditOnPage} />
        <PhoneFrame className="max-w-[min(18.5rem,calc((100dvh-12rem)*9/19.2))]">
          {ready && <ProfileView profile={profile} edit={editOnPage ? { selected, select } : undefined} />}
        </PhoneFrame>
      </aside>

      {/* Preview (mobile). Hidden on the AI tab, which shows its own result and would be covered by it. */}
      {tab !== "ai" && (
      <button
        type="button"
        onClick={() => setPreview(true)}
        className="fixed right-4 bottom-24 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-paper shadow-xl lg:hidden"
      >
        <Eye className="size-4" /> Preview & tap to edit
      </button>
      )}
      <AnimatePresence>
        {preview && (
          <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex flex-col bg-mist lg:hidden">
            <div className="flex h-14 shrink-0 items-center justify-between gap-3 px-4">
              <EditToggle on={editOnPage} setOn={setEditOnPage} compact />
              <button type="button" onClick={() => setPreview(false)} className="grid size-10 shrink-0 place-items-center rounded-full bg-paper" aria-label="Close preview">
                <X className="size-5" />
              </button>
            </div>
            <m.div initial={{ y: 40 }} animate={{ y: 0 }} className="mx-auto w-full max-w-[30rem] flex-1 overflow-y-auto rounded-t-[2rem] px-0 pt-4">
              <ProfileView profile={profile} edit={editOnPage ? { selected, select } : undefined} className="rounded-t-[2rem]" />
            </m.div>
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence>{published && <PublishedDialog qrId={account.qrId} profile={profile} result={published} onClose={() => setPub(null)} />}</AnimatePresence>
    </div>
  );
}

function EditToggle({ on, setOn, compact }: { on: boolean; setOn: (v: boolean) => void; compact?: boolean }) {
  return (
    <div className={cn("inline-flex items-center gap-1 rounded-full border border-line bg-paper p-1 shadow-sm", compact && "text-xs")} role="radiogroup" aria-label="Preview mode">
      {[
        { v: true, label: "Tap to edit", icon: MousePointerClick },
        { v: false, label: "Just view", icon: Eye },
      ].map((o) => (
        <button
          key={o.label}
          type="button"
          role="radio"
          aria-checked={on === o.v}
          onClick={() => setOn(o.v)}
          className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-semibold transition-colors", compact ? "text-xs" : "text-[13px]", on === o.v ? "bg-ink text-paper" : "text-graphite")}
        >
          <o.icon className="size-3.5" /> {o.label}
        </button>
      ))}
    </div>
  );
}

type UP = { profile: Profile; update: (p: Partial<Profile>) => void };

function SectionRow({ id, label, profile, update, onOpen }: UP & { id: SectionId; label: string; onOpen: () => void }) {
  const { s, set } = useSection(profile, update, id);
  const canHide = id !== "header";
  // The star rating row switches `reviews.enabled` (off until the shop turns it on), not a section setting.
  const rating = id === "reviews";
  const hidden = rating ? profile.reviews?.enabled !== true : s.hidden === true;
  const toggle = () =>
    rating ? update({ reviews: { enabled: hidden, googleUrl: profile.reviews?.googleUrl ?? "" } }) : set({ hidden: !s.hidden });
  return (
    <li className={cn("flex items-center gap-2 rounded-2xl border border-line bg-paper p-2 pl-3 transition-colors hover:border-ink", hidden && "opacity-60")}>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 py-1.5 text-left">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mist">
          <SectionIcon id={id} className="size-[1.1rem]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.9375rem] font-bold">{label}</span>
          <span className="block truncate text-sm text-slate">{hidden ? (rating ? "Off" : "Hidden") : blurbs[id]}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-slate" />
      </button>
      {canHide && (
        <button
          type="button"
          onClick={toggle}
          aria-label={hidden ? `Show ${label}` : `Hide ${label}`}
          title={hidden ? "Show" : "Hide"}
          className="grid size-10 shrink-0 place-items-center rounded-full text-graphite hover:bg-mist hover:text-ink"
        >
          {hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      )}
    </li>
  );
}

function SectionPanel({ id, profile, update }: UP & { id: SectionId }) {
  const Ed = sectionEditors[id];
  return <Ed profile={profile} update={update} />;
}

function Block({ title, line, children }: { title: string; line: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="mt-1 mb-5 text-sm text-slate">{line}</p>
      {children}
    </section>
  );
}

function PublishedDialog({ qrId, profile, result, onClose }: { qrId?: string; profile: Profile; result: { slug?: string; error?: string }; onClose: () => void }) {
  if (result.error) {
    return (
      <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm" onClick={onClose}>
        <div onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true" aria-labelledby="publish-error" className="w-full max-w-sm rounded-[2rem] bg-paper p-7 text-center">
          <h2 id="publish-error" className="text-xl font-extrabold">
            Not published
          </h2>
          <p className="mt-2 text-[0.9375rem] text-slate">{result.error}</p>
          <Button className="mt-6 w-full" onClick={onClose}>
            Back to editor
          </Button>
        </div>
      </m.div>
    );
  }
  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <m.div
        initial={{ opacity: 0, y: 30, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20 }}
        transition={{ type: "spring", stiffness: 260, damping: 24 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="published-title"
        className="w-full max-w-sm rounded-[2rem] bg-paper p-7 text-center"
      >
        {qrId ? (
          <div className="mx-auto w-36 rounded-3xl border border-line p-3">
            <Qr value={qrUrl(qrId)} className="w-full" />
          </div>
        ) : (
          <span className="mx-auto grid size-16 place-items-center rounded-full bg-ink text-paper">
            <Check className="size-8" strokeWidth={3} />
          </span>
        )}
        <h2 id="published-title" className="mt-6 text-2xl font-extrabold tracking-tight">
          You&apos;re live.
        </h2>
        <p className="mt-2 text-[0.9375rem] text-slate">{qrId ? `QR ${qrId} now opens ${profile.name || "your page"}.` : "Scan your QR to link it to this page."}</p>
        <div className="mt-6 grid gap-2.5">
          {result.slug && (
            <ButtonLink href={`/p/${result.slug}`} variant="secondary" target="_blank">
              View live page <ArrowUpRight className="size-4" />
            </ButtonLink>
          )}
          <Button className="w-full" onClick={onClose}>
            Keep editing
          </Button>
        </div>
      </m.div>
    </m.div>
  );
}
