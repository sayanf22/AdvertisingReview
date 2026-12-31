"use client";

import { ArrowDown, ArrowUp, BookOpen, ImagePlus, LoaderCircle, Plus, Trash2, Upload, UtensilsCrossed, X } from "lucide-react";
import { uploadImage, type MediaKind } from "@/lib/image";
import { AnimatePresence, m } from "motion/react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, inputClass } from "@/components/ui/field";
import { LinkIcon, linkKindLabel } from "@/components/ui/link-icon";
import { cn } from "@/lib/cn";
import { googleReviewUrlAllowed } from "@/lib/google-review";
import { phoneAllowed } from "@/lib/link-href";
import type { LinkKind, MenuCategory, MenuMode, Profile, ProfileLink, SectionId, SectionSettings } from "@/lib/types";

type P = { profile: Profile; update: (p: Partial<Profile>) => void };

const subtitleLabel = { business: "Category", personal: "Role", menu: "Cuisine", vehicle: "Car model" } as const;
/** Grey examples for empty fields. A new page starts blank, so nothing made up goes live. */
const examples = {
  business: { category: "e.g. Sweet shop", tagline: "e.g. Fresh sweets every morning", about: "e.g. What you sell and when you are open" },
  personal: { category: "e.g. Photographer", tagline: "e.g. Weddings and portraits", about: "e.g. A few lines about you" },
  menu: { category: "e.g. North Indian", tagline: "e.g. Dine-in menu", about: "e.g. Prices include taxes" },
  vehicle: { category: "e.g. White hatchback", tagline: "", about: "A short note for people who scan your car" },
} as const;

/* ---------- section settings ---------- */

export function useSection(profile: Profile, update: P["update"], id: SectionId) {
  const s = profile.sections?.[id] ?? {};
  const set = (patch: SectionSettings) => update({ sections: { ...profile.sections, [id]: { ...s, ...patch } } });
  return { s, set };
}

function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="grid gap-1 rounded-full bg-mist p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn("h-9 rounded-full text-sm font-semibold transition-colors", value === o.id ? "bg-ink text-paper" : "text-graphite hover:text-ink")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SectionStyle({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">{title}</p>
      {children}
    </div>
  );
}

export function ShowToggle({ profile, update, id }: P & { id: SectionId }) {
  const { s, set } = useSection(profile, update, id);
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl bg-mist px-4 py-3">
      <span className="text-sm font-semibold">Show this section</span>
      <span className="relative inline-flex">
        <input type="checkbox" checked={!s.hidden} onChange={(e) => set({ hidden: !e.target.checked })} className="peer sr-only" />
        <span className="h-6 w-11 rounded-full bg-steel transition-colors peer-checked:bg-ink" />
        <span className="absolute top-0.5 left-0.5 size-5 rounded-full bg-paper shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

/* ---------- editors ---------- */

export function HeaderEditor({ profile, update }: P) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState("");
  const { s, set } = useSection(profile, update, "header");
  const vehicle = profile.kind === "vehicle";
  const phone = profile.vehicle?.phone ?? "";
  // The server refuses the draft with any other number; say which field before that happens.
  const phoneOk = !phone || phoneAllowed(phone);

  const onFile = async (file?: File) => {
    setFileError("");
    if (!file) return;
    try {
      update({ logoUrl: await uploadImage(file, "logo") });
    } catch (e) {
      setFileError(e instanceof Error ? e.message : "Could not use that image.");
    }
  };

  return (
    <div className="space-y-6">
      {!vehicle && (
        <div className="flex items-center gap-5 rounded-3xl border border-dashed border-steel p-5">
          <span className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-full bg-mist text-xl font-bold">
            {profile.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.logoUrl} alt="Logo preview" className="size-full object-cover" />
            ) : (
              profile.initials || <Upload className="size-6" />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{profile.kind === "personal" ? "Photo" : "Logo"}</p>
            <p className="mt-0.5 text-xs text-slate">PNG, JPG or WebP, up to 2 MB</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>
                <Upload className="size-4" /> Upload
              </Button>
              {profile.logoUrl && (
                <Button size="sm" variant="ghost" onClick={() => update({ logoUrl: undefined })}>
                  Remove
                </Button>
              )}
            </div>
            {fileError && <p className="mt-2 text-xs font-semibold" role="alert">{fileError}</p>}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        {!vehicle && (
          <Field label={profile.kind === "personal" ? "Your name" : "Name"} htmlFor={`${id}-n`} className="sm:col-span-2">
            <Input id={`${id}-n`} value={profile.name} maxLength={50} onChange={(e) => update({ name: e.target.value })} />
          </Field>
        )}
        {vehicle ? (
          <>
            <Field label="Number plate" htmlFor={`${id}-pl`}>
              <Input
                id={`${id}-pl`}
                value={profile.vehicle?.plate ?? ""}
                maxLength={16}
                placeholder="e.g. TR 01 AB 1234"
                className="font-mono uppercase"
                onChange={(e) => update({ vehicle: { ...profile.vehicle!, plate: e.target.value.toUpperCase() } })}
              />
            </Field>
            <Field label="Car model" htmlFor={`${id}-md`}>
              <Input id={`${id}-md`} value={profile.vehicle?.model ?? ""} maxLength={40} placeholder="e.g. White hatchback" onChange={(e) => update({ vehicle: { ...profile.vehicle!, model: e.target.value } })} />
            </Field>
            <Field label="Owner name" htmlFor={`${id}-on`} hint="Shown on your page">
              <Input
                id={`${id}-on`}
                value={profile.vehicle?.owner ?? ""}
                maxLength={60}
                autoComplete="name"
                onChange={(e) => update({ vehicle: { ...profile.vehicle!, owner: e.target.value } })}
              />
            </Field>
            <Field label="Phone" htmlFor={`${id}-ph`} hint={phoneOk ? "Shown with a Call driver button" : "Check the number"}>
              <Input
                id={`${id}-ph`}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={profile.vehicle?.phone ?? ""}
                maxLength={20}
                aria-invalid={!phoneOk}
                onChange={(e) => update({ vehicle: { ...profile.vehicle!, phone: e.target.value } })}
              />
            </Field>
          </>
        ) : (
          <Field label={subtitleLabel[profile.kind]} htmlFor={`${id}-c`}>
            <Input id={`${id}-c`} value={profile.category} maxLength={40} placeholder={examples[profile.kind].category} onChange={(e) => update({ category: e.target.value })} />
          </Field>
        )}
        <Field label={profile.kind === "menu" ? "Menu label" : "Tagline"} htmlFor={`${id}-t`} className={vehicle ? "sm:col-span-2" : ""}>
          <Input id={`${id}-t`} value={profile.tagline} maxLength={60} placeholder={examples[profile.kind].tagline} onChange={(e) => update({ tagline: e.target.value })} />
        </Field>
      </div>

      {!vehicle && (
        <SectionStyle title="Alignment">
          <Segmented
            label="Header alignment"
            value={s.align ?? (profile.template === "showcase" || profile.template === "glow" || profile.template === "menu-cards" ? "left" : "center")}
            options={[
              { id: "left", label: "Left" },
              { id: "center", label: "Centre" },
            ]}
            onChange={(align) => set({ align })}
          />
        </SectionStyle>
      )}
    </div>
  );
}

export function AboutEditor({ profile, update }: P) {
  const id = useId();
  const { s, set } = useSection(profile, update, "about");
  const vehicle = profile.kind === "vehicle";
  return (
    <div className="space-y-6">
      <Field label={vehicle ? "Note" : "About"} htmlFor={`${id}-a`} hint={`${profile.about.length}/240`}>
        <Textarea id={`${id}-a`} value={profile.about} maxLength={240} placeholder={examples[profile.kind].about} onChange={(e) => update({ about: e.target.value })} />
      </Field>
      {!vehicle && (
        <>
          <SectionStyle title="Box style">
            <Segmented
              label="About style"
              value={s.tone ?? "card"}
              options={[
                { id: "plain", label: "Plain" },
                { id: "card", label: "Card" },
                { id: "accent", label: "Colour" },
              ]}
              onChange={(tone) => set({ tone })}
            />
          </SectionStyle>
          <SectionStyle title="Alignment">
            <Segmented
              label="About alignment"
              value={s.align ?? "left"}
              options={[
                { id: "left", label: "Left" },
                { id: "center", label: "Centre" },
              ]}
              onChange={(align) => set({ align })}
            />
          </SectionStyle>
        </>
      )}
      <ShowToggle profile={profile} update={update} id="about" />
    </div>
  );
}

const kinds = Object.keys(linkKindLabel) as LinkKind[];

export function LinksEditor({ profile, update }: P) {
  const { s, set } = useSection(profile, update, "links");
  const setLinks = (links: ProfileLink[]) => update({ links });
  const patch = (i: number, p: Partial<ProfileLink>) => setLinks(profile.links.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= profile.links.length) return;
    const next = [...profile.links];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setLinks(next);
  };
  const columnsSupported = profile.template === "centred" || profile.template === "hero-grid";

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate">The first button is the main one.</p>
      <ul className="space-y-3">
        <AnimatePresence initial={false}>
          {profile.links.map((link, i) => (
            <m.li key={link.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <div className={cn("rounded-3xl border p-4", i === 0 ? "border-ink" : "border-line")}>
                <div className="flex items-center gap-3">
                  <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", i === 0 ? "bg-ink text-paper" : "bg-mist")}>
                    <LinkIcon kind={link.kind} className="size-4" />
                  </span>
                  <select
                    value={link.kind}
                    onChange={(e) => {
                      const kind = e.target.value as LinkKind;
                      patch(i, { kind, label: link.label || linkKindLabel[kind] });
                    }}
                    aria-label="Button type"
                    className="h-10 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-mist px-4 text-sm font-semibold outline-none focus:ring-2 focus:ring-ink"
                  >
                    {kinds.map((k) => (
                      <option key={k} value={k}>
                        {linkKindLabel[k]}
                      </option>
                    ))}
                  </select>
                  <div className="flex shrink-0 items-center">
                    <IconBtn label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
                      <ArrowUp className="size-4" />
                    </IconBtn>
                    <IconBtn label="Move down" onClick={() => move(i, 1)} disabled={i === profile.links.length - 1}>
                      <ArrowDown className="size-4" />
                    </IconBtn>
                    <IconBtn label="Remove" onClick={() => setLinks(profile.links.filter((_, k) => k !== i))}>
                      <Trash2 className="size-4" />
                    </IconBtn>
                  </div>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1.4fr]">
                  <input className={inputClass} value={link.label} maxLength={40} placeholder="Button text" aria-label="Button text" onChange={(e) => patch(i, { label: e.target.value })} />
                  <input
                    className={inputClass}
                    value={link.url === "#" ? "" : link.url}
                    maxLength={300}
                    placeholder={link.kind === "whatsapp" || link.kind === "phone" ? "Phone number" : link.kind === "email" ? "Email address" : "https://"}
                    aria-label="Link"
                    onChange={(e) => patch(i, { url: e.target.value })}
                  />
                </div>
              </div>
            </m.li>
          ))}
        </AnimatePresence>
      </ul>
      <Button
        variant="secondary"
        className="w-full border-dashed"
        disabled={profile.links.length >= 12}
        onClick={() => setLinks([...profile.links, { id: `n${Date.now()}`, kind: "link", label: "", url: "" }])}
      >
        <Plus className="size-4" /> Add button
      </Button>
      {columnsSupported && (
        <SectionStyle title="Layout">
          <Segmented
            label="Button layout"
            value={s.columns ?? (profile.template === "hero-grid" ? 2 : 1)}
            options={[
              { id: 1, label: "List" },
              { id: 2, label: "Two columns" },
            ]}
            onChange={(columns) => set({ columns })}
          />
        </SectionStyle>
      )}
      <ShowToggle profile={profile} update={update} id="links" />
    </div>
  );
}

/** Small image picker used for photos and dishes. The image is uploaded (POST /api/me/media) when picked. */
export function PhotoPicker({ src, onPick, label, kind = "gallery" }: { src?: string; onPick: (src?: string) => void; label: string; kind?: MediaKind }) {
  const ref = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <span className="relative shrink-0">
      <button
        type="button"
        onClick={() => ref.current?.click()}
        disabled={busy}
        aria-label={src ? `Change ${label}` : `Add ${label}`}
        title={src ? "Change photo" : "Add photo"}
        className="grid size-12 place-items-center overflow-hidden rounded-xl bg-paper ring-1 ring-line transition-shadow hover:ring-ink"
      >
        {busy ? (
          <LoaderCircle className="size-4 animate-spin text-slate" />
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className="size-full object-cover" />
        ) : (
          <ImagePlus className="size-4 text-slate" />
        )}
      </button>
      {src && (
        <button type="button" onClick={() => onPick(undefined)} aria-label={`Remove ${label}`} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-ink text-paper">
          <X className="size-3" />
        </button>
      )}
      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          try {
            setError("");
            onPick(await uploadImage(f, kind));
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not use that image.");
          } finally {
            setBusy(false);
          }
        }}
      />
      {error && <span className="absolute top-full left-0 mt-1 w-48 text-[11px] font-semibold" role="alert">{error}</span>}
    </span>
  );
}

export function GalleryEditor({ profile, update }: P) {
  const g = profile.gallery;
  const patch = (i: number, p: Partial<(typeof g)[number]>) => update({ gallery: g.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  return (
    <div className="space-y-6">
      <p className="text-sm text-slate">Add up to 8 photos. Tap the square to upload.</p>
      <ul className="space-y-2.5">
        {g.map((item, i) => (
          <li key={item.id} className="flex items-center gap-3 rounded-2xl bg-mist p-2.5">
            <PhotoPicker src={item.src} label={`photo ${i + 1}`} onPick={(src) => patch(i, { src })} />
            <input className={cn(inputClass, "h-11")} value={item.label} maxLength={30} placeholder="Caption" aria-label={`Photo ${i + 1} caption`} onChange={(e) => patch(i, { label: e.target.value })} />
            <IconBtn label="Remove photo" onClick={() => update({ gallery: g.filter((_, k) => k !== i) })}>
              <Trash2 className="size-4" />
            </IconBtn>
          </li>
        ))}
      </ul>
      <Button variant="secondary" className="w-full border-dashed" disabled={g.length >= 8} onClick={() => update({ gallery: [...g, { id: `g${Date.now()}`, label: `Photo ${g.length + 1}` }] })}>
        <Plus className="size-4" /> Add photo
      </Button>
      <ShowToggle profile={profile} update={update} id="gallery" />
    </div>
  );
}

/** Switch between uploaded menu photos (default) and a dish list. Both are kept, so switching never loses work. */
export function MenuModeToggle({ value, onChange }: { value: MenuMode; onChange: (m: MenuMode) => void }) {
  const options: { id: MenuMode; title: string; line: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "pages", title: "Menu photos", line: "Upload each page of your menu", icon: BookOpen },
    { id: "dishes", title: "Dishes", line: "Dish names with photos", icon: UtensilsCrossed },
  ];
  return (
    <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="How the menu is shown">
      {options.map((o) => {
        const on = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={cn("flex flex-col items-start gap-2 rounded-2xl border-2 p-3.5 text-left transition-colors", on ? "border-ink bg-ink text-paper" : "border-line bg-paper hover:border-steel")}
          >
            <span className={cn("grid size-9 place-items-center rounded-xl", on ? "bg-paper/15" : "bg-mist")}>
              <o.icon className="size-4" />
            </span>
            <span className="text-sm font-bold">{o.title}</span>
            <span className={cn("text-xs leading-snug", on ? "text-white/75" : "text-slate")}>{o.line}</span>
          </button>
        );
      })}
    </div>
  );
}

export function MenuEditor({ profile, update }: P) {
  const mode: MenuMode = profile.menuMode ?? "pages";
  return (
    <div className="space-y-6">
      <MenuModeToggle value={mode} onChange={(menuMode) => update({ menuMode })} />
      {mode === "pages" ? <MenuPagesEditor profile={profile} update={update} /> : <DishesEditor profile={profile} update={update} />}
      <ShowToggle profile={profile} update={update} id="menu" />
    </div>
  );
}

function MenuPagesEditor({ profile, update }: P) {
  const pages = profile.menuPages ?? [];
  const set = (next: typeof pages) => update({ menuPages: next });
  const patch = (i: number, p: Partial<(typeof pages)[number]>) => set(pages.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= pages.length) return;
    const next = [...pages];
    [next[i], next[j]] = [next[j]!, next[i]!];
    set(next);
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate">Add one photo per menu page, in order. Clear, straight photos read best. Up to 12 pages.</p>
      <ul className="space-y-2.5">
        {pages.map((p, i) => (
          <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-mist p-2.5">
            <span className="w-6 shrink-0 text-center text-xs font-bold text-slate tabular-nums">{i + 1}</span>
            <PhotoPicker src={p.src} label={`menu page ${i + 1}`} kind="menu_page" onPick={(src) => patch(i, { src })} />
            <input className={cn(inputClass, "h-11 min-w-0")} value={p.label} maxLength={30} placeholder={`Page ${i + 1}`} aria-label={`Page ${i + 1} name`} onChange={(e) => patch(i, { label: e.target.value })} />
            <div className="flex shrink-0">
              <IconBtn label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
                <ArrowUp className="size-4" />
              </IconBtn>
              <IconBtn label="Remove page" onClick={() => set(pages.filter((_, k) => k !== i))}>
                <Trash2 className="size-4" />
              </IconBtn>
            </div>
          </li>
        ))}
      </ul>
      <AddMenuPage disabled={pages.length >= 12} onAdd={(src) => set([...pages, { id: `mp${Date.now()}`, label: `Page ${pages.length + 1}`, src }])} />
    </div>
  );
}

/** Big "add page" button that opens the file picker straight away. */
function AddMenuPage({ disabled, onAdd }: { disabled: boolean; onAdd: (src: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => ref.current?.click()}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-steel bg-paper px-4 py-5 text-sm font-semibold transition-colors hover:border-ink disabled:opacity-50"
      >
        <ImagePlus className="size-5" /> {busy ? "Adding…" : disabled ? "12 pages added" : "Add menu page"}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          setError("");
          try {
            onAdd(await uploadImage(f, "menu_page"));
          } catch (err) {
            setError(err instanceof Error ? err.message : "Could not use that image.");
          } finally {
            setBusy(false);
          }
        }}
      />
      {error && <p className="mt-2 text-xs font-semibold" role="alert">{error}</p>}
    </div>
  );
}

/** Prominent card at the top of the editor for QR Menu pages: upload menu photos straight away. */
export function MenuUploadCard({ profile, update, onOpen }: P & { onOpen: () => void }) {
  const mode: MenuMode = profile.menuMode ?? "pages";
  const pages = profile.menuPages ?? [];
  const dishes = (profile.menu ?? []).reduce((n, c) => n + c.items.length, 0);
  return (
    <section className="mb-6 rounded-3xl border-2 border-ink bg-paper p-4 sm:p-5" aria-labelledby="menu-upload-title">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-ink text-paper">
          <Upload className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 id="menu-upload-title" className="text-lg font-bold">
            Your menu
          </h2>
          <p className="text-sm text-slate">
            {mode === "pages"
              ? pages.length
                ? `${pages.length} of 12 pages added. Visitors see them in this order.`
                : "No pages yet. Visitors see an example until you upload your menu photos."
              : `${dishes} ${dishes === 1 ? "dish" : "dishes"} added.`}
          </p>
        </div>
      </div>
      <div className="mt-4">
        <MenuModeToggle value={mode} onChange={(menuMode) => update({ menuMode })} />
      </div>
      {mode === "pages" ? (
        <div className="mt-4 space-y-3">
          {pages.length > 0 && (
            <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Menu pages">
              {pages.map((p, i) => (
                <li key={p.id} className="relative h-24 w-[4.5rem] shrink-0 overflow-hidden rounded-xl border border-line bg-mist">
                  {p.src ? (
                    // eslint-disable-next-line @next/next/no-img-element -- local data URL preview
                    <img src={p.src} alt={p.label || `Page ${i + 1}`} className="size-full object-contain" />
                  ) : (
                    <span className="grid size-full place-items-center text-xs text-slate">No photo</span>
                  )}
                  <span className="absolute bottom-1 left-1 rounded-full bg-ink px-1.5 text-[10px] font-bold text-paper tabular-nums">{i + 1}</span>
                </li>
              ))}
            </ul>
          )}
          <AddMenuPage disabled={pages.length >= 12} onAdd={(src) => update({ menuPages: [...pages, { id: `mp${Date.now()}`, label: `Page ${pages.length + 1}`, src }] })} />
        </div>
      ) : null}
      <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={onOpen}>
        {mode === "pages" ? "Rename, reorder or remove pages" : "Add and edit dishes"}
      </Button>
    </section>
  );
}

function DishesEditor({ profile, update }: P) {
  const menu = profile.menu ?? [];
  const setMenu = (next: MenuCategory[]) => update({ menu: next });
  const patchCat = (ci: number, p: Partial<MenuCategory>) => setMenu(menu.map((c, k) => (k === ci ? { ...c, ...p } : c)));

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate">Add a photo and name for each dish. Price is optional.</p>
      {menu.map((cat, ci) => (
        <div key={cat.id} className="rounded-3xl border border-line p-4">
          <div className="flex items-center gap-2">
            <input className={cn(inputClass, "font-bold")} value={cat.title} maxLength={30} aria-label="Category name" onChange={(e) => patchCat(ci, { title: e.target.value })} />
            <IconBtn label="Remove category" onClick={() => setMenu(menu.filter((_, k) => k !== ci))}>
              <Trash2 className="size-4" />
            </IconBtn>
          </div>
          <ul className="mt-3 space-y-2">
            {cat.items.map((it, ii) => {
              const patchItem = (p: Partial<typeof it>) => patchCat(ci, { items: cat.items.map((x, k) => (k === ii ? { ...x, ...p } : x)) });
              return (
                <li key={it.id} className="flex items-center gap-2.5 rounded-2xl bg-mist p-2.5">
                  <PhotoPicker src={it.img} label="dish photo" kind="dish" onPick={(img) => patchItem({ img })} />
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_6rem]">
                    <input className={cn(inputClass, "h-10")} value={it.name} maxLength={40} placeholder="Dish name" aria-label="Dish name" onChange={(e) => patchItem({ name: e.target.value })} />
                    <input className={cn(inputClass, "h-10")} value={it.price ?? ""} maxLength={10} placeholder="Price" aria-label="Price (optional)" onChange={(e) => patchItem({ price: e.target.value || undefined })} />
                  </div>
                  <button
                    type="button"
                    onClick={() => patchItem({ veg: it.veg === true ? false : it.veg === false ? undefined : true })}
                    aria-label={it.veg === undefined ? "Set veg or non-veg" : it.veg ? "Veg (tap to change)" : "Non-veg (tap to change)"}
                    title="Veg / non-veg"
                    className="grid size-9 shrink-0 place-items-center rounded-full bg-paper"
                  >
                    <span className="grid size-4 place-items-center rounded-[3px] border-[1.5px]" style={{ borderColor: it.veg === undefined ? "#c9c9c9" : it.veg ? "#16a34a" : "#b91c1c" }}>
                      <span className="size-2 rounded-full" style={{ background: it.veg === undefined ? "transparent" : it.veg ? "#16a34a" : "#b91c1c" }} />
                    </span>
                  </button>
                  <IconBtn label="Remove dish" onClick={() => patchCat(ci, { items: cat.items.filter((_, k) => k !== ii) })}>
                    <X className="size-4" />
                  </IconBtn>
                </li>
              );
            })}
          </ul>
          <Button size="sm" variant="ghost" className="mt-2" disabled={cat.items.length >= 60} onClick={() => patchCat(ci, { items: [...cat.items, { id: `i${Date.now()}`, name: "" }] })}>
            <Plus className="size-4" /> Add dish
          </Button>
        </div>
      ))}
      <Button variant="secondary" className="w-full border-dashed" disabled={menu.length >= 15} onClick={() => setMenu([...menu, { id: `c${Date.now()}`, title: "New category", items: [] }])}>
        <Plus className="size-4" /> Add category
      </Button>
    </div>
  );
}
export function VehicleEditor({ profile, update }: P) {
  const v = profile.vehicle ?? { plate: "", model: "", messages: [] };
  const setMsgs = (messages: string[]) => update({ vehicle: { ...v, messages } });
  return (
    <div className="space-y-5">
      <p className="text-sm text-slate">Messages people can send you with one tap. Each alert is emailed to your sign-in email.</p>
      <ul className="space-y-2">
        {v.messages.map((msg, i) => (
          <li key={i} className="flex items-center gap-2">
            <input className={inputClass} value={msg} maxLength={40} aria-label={`Alert ${i + 1}`} onChange={(e) => setMsgs(v.messages.map((x, k) => (k === i ? e.target.value : x)))} />
            <IconBtn label="Remove alert" onClick={() => setMsgs(v.messages.filter((_, k) => k !== i))}>
              <X className="size-4" />
            </IconBtn>
          </li>
        ))}
      </ul>
      <Button variant="secondary" className="w-full border-dashed" disabled={v.messages.length >= 6} onClick={() => setMsgs([...v.messages, "New alert"])}>
        <Plus className="size-4" /> Add alert
      </Button>
    </div>
  );
}

/**
 * Star rating block (Business and QR Menu). The switch writes `reviews.enabled` and keeps the link. The
 * server refuses a draft whose link is not a Google review address (src/lib/google-review.ts), so the
 * field says so before that happens.
 */
export function ReviewsEditor({ profile, update }: P) {
  const id = useId();
  const reviews = profile.reviews ?? { enabled: false, googleUrl: "" };
  const urlOk = !reviews.googleUrl || googleReviewUrlAllowed(reviews.googleUrl);
  return (
    <div className="space-y-6">
      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl bg-mist px-4 py-3">
        <span className="text-sm font-semibold">Show star rating on my page</span>
        <span className="relative inline-flex">
          <input
            type="checkbox"
            checked={reviews.enabled}
            onChange={(e) => update({ reviews: { ...reviews, enabled: e.target.checked } })}
            className="peer sr-only"
          />
          <span className="h-6 w-11 rounded-full bg-steel transition-colors peer-checked:bg-ink" />
          <span className="absolute top-0.5 left-0.5 size-5 rounded-full bg-paper shadow transition-transform peer-checked:translate-x-5" />
        </span>
      </label>
      <p className="text-sm text-slate">Visitors tap 1 to 5 stars. 1 to 3 stars can leave you a private note, which you read under Reviews in your dashboard.</p>
      <Field label="Google review link" htmlFor={`${id}-g`}>
        <Input
          id={`${id}-g`}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={reviews.googleUrl}
          maxLength={300}
          placeholder="https://g.page/r/…/review"
          aria-invalid={!urlOk}
          aria-describedby={`${id}-gh`}
          onChange={(e) => update({ reviews: { ...reviews, googleUrl: e.target.value.trim() } })}
        />
      </Field>
      {!urlOk && (
        <p className="rounded-2xl bg-mist px-4 py-3 text-sm font-semibold" role="alert">
          Use your Google review link (https://g.page/… or https://search.google.com/…).
        </p>
      )}
      <div id={`${id}-gh`} className="space-y-2 text-sm text-slate">
        <p>Paste your Google review link (it starts with https://g.page/ or https://search.google.com/). Without one, 4 and 5 stars show a thank-you.</p>
        <p>
          Google&apos;s review policy doesn&apos;t allow sending only happy customers to Google (review gating), and Google may remove your reviews if it
          finds this.
        </p>
      </div>
    </div>
  );
}

function IconBtn({ label, children, ...rest }: { label: string; children: React.ReactNode } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="grid size-9 shrink-0 place-items-center rounded-full text-graphite transition-colors hover:bg-paper hover:text-ink disabled:opacity-30"
      {...rest}
    >
      {children}
    </button>
  );
}

export const sectionEditors: Record<SectionId, React.ComponentType<P>> = {
  header: HeaderEditor,
  about: AboutEditor,
  links: LinksEditor,
  gallery: GalleryEditor,
  menu: MenuEditor,
  vehicle: VehicleEditor,
  reviews: ReviewsEditor,
};
