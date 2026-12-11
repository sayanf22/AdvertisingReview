"use client";

import { Check, ChevronDown, ImagePlus, LayoutTemplate, MousePointerClick, Paintbrush, Pipette, RotateCcw, Trash2, Type, UserRound } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { fileToDataUrl } from "@/lib/image";
import { accentSwatches, backgroundSwatches, defaultStyle, isHex, readableOn, withDefaults } from "@/lib/style";
import { palettes } from "@/lib/templates";
import type { ProfileStyle } from "@/lib/types";

/** Palette cards: one tap sets background and button colour together. */
export function PaletteGrid({ value, onChange }: { value: ProfileStyle; onChange: (p: Partial<ProfileStyle>) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
      {palettes.map((p) => {
        const on = value.bgType === "solid" && p.background.toLowerCase() === value.background.toLowerCase() && p.accent.toLowerCase() === value.accent.toLowerCase();
        return (
          <button
            key={p.name}
            type="button"
            onClick={() => onChange({ bgType: "solid", background: p.background, accent: p.accent, textColor: undefined })}
            aria-pressed={on}
            className={cn(
              "group relative overflow-hidden rounded-2xl border-2 text-left transition-[border-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md",
              on ? "border-ink shadow-md" : "border-line hover:border-steel",
            )}
          >
            <span className="flex h-16 flex-col justify-end gap-1.5 p-2.5" style={{ background: p.background }}>
              <span className="h-2.5 w-3/4 rounded-full" style={{ background: p.accent }} />
              <span className="h-2.5 w-1/2 rounded-full opacity-25" style={{ background: readableOn(p.background) }} />
            </span>
            <span className="flex items-center justify-between gap-1 bg-paper px-2.5 py-2">
              <span className="truncate text-xs font-semibold">{p.name}</span>
              <span className={cn("grid size-5 shrink-0 place-items-center rounded-full transition-colors", on ? "bg-ink text-paper" : "border border-line text-transparent group-hover:text-slate")}>
                <Check className="size-3" strokeWidth={3} />
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

type Group = "background" | "text" | "logo" | "buttons" | "layout";

/** Grouped controls, one group open at a time to keep the panel clean. */
export function Customizer({ value: raw, onChange, className }: { value: ProfileStyle; onChange: (patch: Partial<ProfileStyle>) => void; className?: string }) {
  const value = withDefaults(raw);
  const [open, setOpen] = useState<Group | null>("background");
  const toggle = (g: Group) => setOpen((o) => (o === g ? null : g));

  return (
    <div className={cn("divide-y divide-line overflow-hidden rounded-3xl border border-line bg-paper", className)}>
      <Accordion id="background" icon={Paintbrush} title="Background" open={open} toggle={toggle}>
        <Segmented
          label="Background type"
          value={value.bgType}
          options={[
            { id: "solid", label: "Colour" },
            { id: "gradient", label: "Gradient" },
            { id: "image", label: "Image" },
          ]}
          onChange={(bgType) => onChange({ bgType })}
        />
        {value.bgType !== "image" && (
          <Field title={value.bgType === "gradient" ? "From" : "Colour"}>
            <ColorPicker value={value.background} swatches={backgroundSwatches} onChange={(c) => onChange({ background: c })} />
          </Field>
        )}
        {value.bgType === "gradient" && (
          <>
            <Field title="To">
              <ColorPicker value={value.gradientTo} swatches={["#e8ecf4", "#fde68a", "#fbcfe8", "#bbf7d0", "#1e293b", "#3b0764"]} onChange={(c) => onChange({ gradientTo: c })} />
            </Field>
            <Field title="Direction" aside={`${value.gradientAngle}°`}>
              <Slider value={Math.round(value.gradientAngle / 3.6)} onChange={(v) => onChange({ gradientAngle: Math.round(v * 3.6) })} left="0°" right="360°" label="Gradient direction" />
            </Field>
          </>
        )}
        {value.bgType === "image" && <BackgroundImage value={value} onChange={onChange} />}
      </Accordion>

      <Accordion id="text" icon={Type} title="Text" open={open} toggle={toggle}>
        <Field title="Text colour">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onChange({ textColor: undefined })}
              aria-pressed={!value.textColor}
              className={cn("h-10 rounded-xl border-2 px-3.5 text-xs font-semibold transition-colors", !value.textColor ? "border-ink bg-ink text-paper" : "border-line hover:border-ink")}
            >
              Automatic
            </button>
            {["#0a0a0a", "#ffffff", "#334155", "#7c2d12"].map((c) => (
              <Swatch key={c} colour={c} on={value.textColor?.toLowerCase() === c} onClick={() => onChange({ textColor: c })} />
            ))}
            <CustomColour value={value.textColor ?? readableOn(value.background)} onChange={(c) => onChange({ textColor: c })} active={!!value.textColor && !["#0a0a0a", "#ffffff", "#334155", "#7c2d12"].includes(value.textColor.toLowerCase())} />
          </div>
        </Field>
        <Field title="Heading size" aside={sizeName(value.headingSize)}>
          <Slider value={value.headingSize} onChange={(v) => onChange({ headingSize: v })} left="Small" right="Large" label="Heading size" />
        </Field>
      </Accordion>

      <Accordion id="logo" icon={UserRound} title="Logo" open={open} toggle={toggle}>
        <Field title="Shape">
          <Segmented
            label="Logo shape"
            value={value.avatarShape}
            options={[
              { id: "circle", label: "Circle" },
              { id: "rounded", label: "Rounded" },
              { id: "square", label: "Square" },
            ]}
            onChange={(avatarShape) => onChange({ avatarShape })}
          />
        </Field>
        <Field title="Size" aside={sizeName(value.avatarSize)}>
          <Slider value={value.avatarSize} onChange={(v) => onChange({ avatarSize: v })} left="Small" right="Large" label="Logo size" />
        </Field>
      </Accordion>

      <Accordion id="buttons" icon={MousePointerClick} title="Buttons" open={open} toggle={toggle}>
        <Field title="Button colour">
          <ColorPicker value={value.accent} swatches={accentSwatches} onChange={(c) => onChange({ accent: c })} />
        </Field>
        <Field title="Style">
          <Segmented
            label="Button style"
            value={value.buttonStyle}
            options={[
              { id: "outline", label: "Outline" },
              { id: "soft", label: "Soft" },
              { id: "solid", label: "Solid" },
            ]}
            onChange={(buttonStyle) => onChange({ buttonStyle })}
          />
        </Field>
        <Field title="Size" aside={sizeName(value.buttonSize)}>
          <Slider value={value.buttonSize} onChange={(v) => onChange({ buttonSize: v })} left="Small" right="Large" label="Button size" />
        </Field>
        <Field title="Corners" aside={value.radius >= 96 ? "Round" : value.radius <= 5 ? "Square" : `${value.radius}%`}>
          <Slider value={value.radius} onChange={(v) => onChange({ radius: v })} left="Square" right="Round" label="Corner roundness" />
        </Field>
        <Field title="Border" aside={`${value.buttonBorder} px`}>
          <Slider value={value.buttonBorder * 25} onChange={(v) => onChange({ buttonBorder: Math.round(v / 25) })} left="None" right="Thick" label="Button border" step={25} />
        </Field>
        <Field title="Shadow">
          <Segmented
            label="Button shadow"
            value={value.buttonShadow}
            options={[
              { id: "none", label: "None" },
              { id: "soft", label: "Soft" },
              { id: "lifted", label: "Lifted" },
            ]}
            onChange={(buttonShadow) => onChange({ buttonShadow })}
          />
        </Field>
        <Field title="Text position">
          <Segmented
            label="Button text position"
            value={value.buttonAlign}
            options={[
              { id: "left", label: "Left" },
              { id: "center", label: "Centre" },
            ]}
            onChange={(buttonAlign) => onChange({ buttonAlign })}
          />
        </Field>
        <Toggle label="Show icons" checked={value.showIcons} onChange={(showIcons) => onChange({ showIcons })} />
      </Accordion>

      <Accordion id="layout" icon={LayoutTemplate} title="Layout and motion" open={open} toggle={toggle}>
        <Field title="Spacing" aside={value.spacing < 34 ? "Compact" : value.spacing < 67 ? "Normal" : "Roomy"}>
          <Slider value={value.spacing} onChange={(v) => onChange({ spacing: v })} left="Compact" right="Roomy" label="Spacing" />
        </Field>
        <Toggle label="Animations" checked={value.animate} onChange={(animate) => onChange({ animate })} />
        <button
          type="button"
          onClick={() => onChange({ ...defaultStyle, bgType: value.bgType, background: value.background, gradientTo: value.gradientTo, bgImage: value.bgImage, accent: value.accent })}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-graphite hover:bg-mist hover:text-ink"
        >
          <RotateCcw className="size-3.5" /> Reset everything except colours
        </button>
      </Accordion>
    </div>
  );
}

const sizeName = (v: number) => (v < 34 ? "Small" : v < 67 ? "Medium" : "Large");

function Accordion({
  id,
  icon: Icon,
  title,
  open,
  toggle,
  children,
}: {
  id: Group;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  open: Group | null;
  toggle: (g: Group) => void;
  children: React.ReactNode;
}) {
  const on = open === id;
  return (
    <div>
      <button type="button" onClick={() => toggle(id)} aria-expanded={on} className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-mist/60">
        <span className={cn("grid size-9 place-items-center rounded-xl transition-colors", on ? "bg-ink text-paper" : "bg-mist")}>
          <Icon className="size-4" />
        </span>
        <span className="flex-1 text-[0.9375rem] font-bold">{title}</span>
        <ChevronDown className={cn("size-4 text-slate transition-transform duration-300", on && "rotate-180")} />
      </button>
      <AnimatePresence initial={false}>
        {on && (
          <m.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} className="overflow-hidden">
            <div className="space-y-5 px-5 pt-1 pb-5">{children}</div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Field({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold">{title}</p>
        {aside && <p className="text-xs font-semibold text-slate">{aside}</p>}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="grid gap-1 rounded-full bg-mist p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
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

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl bg-mist px-4 py-3">
      <span className="text-sm font-semibold">{label}</span>
      <span className="relative inline-flex">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span className="h-6 w-11 rounded-full bg-steel transition-colors peer-checked:bg-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink" />
        <span className="absolute top-0.5 left-0.5 size-5 rounded-full bg-paper shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

export function Slider({ value, onChange, left, right, label, step = 1 }: { value: number; onChange: (v: number) => void; left: string; right: string; label: string; step?: number }) {
  return (
    <div>
      <input
        type="range"
        min={0}
        max={100}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="range w-full"
        style={{ "--fill": `${value}%` } as React.CSSProperties}
      />
      <div className="mt-1.5 flex justify-between text-[0.6875rem] font-semibold text-slate">
        <span>{left}</span>
        <span>{right}</span>
      </div>
    </div>
  );
}

function Swatch({ colour, on, onClick }: { colour: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Colour ${colour}`}
      aria-pressed={on}
      title={colour.toUpperCase()}
      className={cn("grid size-10 place-items-center rounded-xl ring-1 ring-line transition-transform hover:scale-110 hover:shadow-md", on && "ring-2 ring-ink ring-offset-2")}
      style={{ background: colour }}
    >
      {on && <Check className="size-4" strokeWidth={3} style={{ color: readableOn(colour) }} />}
    </button>
  );
}

function CustomColour({ value, onChange, active }: { value: string; onChange: (c: string) => void; active: boolean }) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "relative inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border-2 border-dashed px-3 text-xs font-semibold transition-colors hover:border-ink",
        active ? "border-ink" : "border-steel",
      )}
    >
      <span className="grid size-5 place-items-center rounded-md ring-1 ring-line" style={{ background: value }}>
        <Pipette className="size-3" style={{ color: readableOn(value) }} />
      </span>
      Custom
      <input id={id} type="color" value={isHex(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" aria-label="Pick a custom colour" />
    </label>
  );
}

function ColorPicker({ value, swatches, onChange }: { value: string; swatches: string[]; onChange: (c: string) => void }) {
  const [text, setText] = useState(value);
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setText(value);
  }
  const custom = !swatches.some((c) => c.toLowerCase() === value.toLowerCase());

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {swatches.map((c) => (
          <Swatch key={c} colour={c} on={c.toLowerCase() === value.toLowerCase()} onClick={() => onChange(c)} />
        ))}
        <CustomColour value={value} onChange={onChange} active={custom} />
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold text-slate">Colour code</span>
        <input
          value={text}
          maxLength={7}
          spellCheck={false}
          aria-label="Colour code"
          onChange={(e) => {
            const v = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`;
            setText(v);
            if (isHex(v)) onChange(v.toLowerCase());
          }}
          className="h-8 w-24 rounded-lg border border-line bg-paper px-2 font-mono text-sm font-semibold uppercase outline-none focus:border-ink"
        />
      </div>
    </div>
  );
}

function BackgroundImage({ value, onChange }: { value: ProfileStyle; onChange: (p: Partial<ProfileStyle>) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const pick = async (file?: File) => {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      onChange({ bgImage: await fileToDataUrl(file, 1280) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not use that image.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <span className="grid h-24 w-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-mist ring-1 ring-line">
          {value.bgImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={value.bgImage} alt="Background preview" className="size-full object-cover" />
          ) : (
            <ImagePlus className="size-5 text-slate" />
          )}
        </span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => ref.current?.click()}
            disabled={busy}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-semibold text-paper disabled:opacity-50"
          >
            <ImagePlus className="size-4" /> {value.bgImage ? "Change image" : "Upload image"}
          </button>
          {value.bgImage && (
            <button type="button" onClick={() => onChange({ bgImage: undefined })} className="inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 text-sm font-semibold hover:border-ink">
              <Trash2 className="size-4" /> Remove
            </button>
          )}
        </div>
        <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      {error && (
        <p className="text-xs font-semibold" role="alert">
          {error}
        </p>
      )}
      <Field title="Tint colour" aside="Keeps text readable">
        <ColorPicker value={value.background} swatches={["#ffffff", "#0a0a0a", "#1e293b", "#faf7f2"]} onChange={(c) => onChange({ background: c })} />
      </Field>
      <Field title="Tint strength" aside={`${value.overlay}%`}>
        <Slider value={Math.round(value.overlay * 1.25)} onChange={(v) => onChange({ overlay: Math.round(v / 1.25) })} left="Light" right="Strong" label="Tint strength" />
      </Field>
    </div>
  );
}
