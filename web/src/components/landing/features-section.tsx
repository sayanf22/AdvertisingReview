import {
  BarChart3,
  Boxes,
  KeyRound,
  LayoutDashboard,
  Nfc,
  QrCode,
  SquarePen,
  Zap,
} from "lucide-react";
import { Reveal } from "@/components/ui/reveal";
import { TextReveal } from "@/components/ui/text-reveal";

const items = [
  { icon: QrCode, title: "Dynamic QR", line: "Print once, update anytime" },
  { icon: Boxes, title: "Bulk generation", line: "Many codes at once" },
  { icon: KeyRound, title: "Approved sign-ups", line: "The shop checks every sign-up before a card goes live" },
  { icon: SquarePen, title: "Shopkeeper editor", line: "Info, logo and links" },
  { icon: LayoutDashboard, title: "Admin dashboard", line: "Batches, codes, businesses" },
  { icon: Nfc, title: "NFC ready", line: "Same page, tap or scan" },
  { icon: BarChart3, title: "Analytics", line: "Views, scans and clicks" },
];

export function FeaturesSection() {
  return (
    <section id="features" className="section-y scroll-mt-16">
      <div className="wrap">
        <div className="max-w-2xl">
          <p className="eyebrow text-slate">Features</p>
          <TextReveal lines={["Everything included."]} className="mt-4 text-4xl leading-[1.05] font-extrabold tracking-[-0.03em] md:text-5xl xl:text-6xl" />
        </div>
        <div className="mt-12 grid grid-cols-2 gap-3 md:mt-16 md:gap-4 lg:grid-cols-4">
          {items.map((it, i) => (
            <Reveal key={it.title} delay={(i % 4) * 0.06}>
              <div className="group h-full rounded-3xl border border-line p-5 transition-colors duration-300 hover:border-ink md:p-7">
                <span className="grid size-11 place-items-center rounded-full border border-line transition-colors duration-300 group-hover:border-ink group-hover:bg-ink group-hover:text-paper">
                  <it.icon className="size-5" strokeWidth={1.9} />
                </span>
                <p className="mt-8 text-[0.9375rem] font-bold md:mt-12 md:text-lg">{it.title}</p>
                <p className="mt-1 text-sm text-slate">{it.line}</p>
              </div>
            </Reveal>
          ))}
          <Reveal delay={0.18}>
            <div className="flex h-full flex-col rounded-3xl bg-ink p-5 text-paper md:p-7">
              <span className="grid size-11 place-items-center rounded-full bg-white/10">
                <Zap className="size-5" strokeWidth={1.9} />
              </span>
              <p className="mt-8 text-[0.9375rem] font-bold md:mt-12 md:text-lg">Not a link list.</p>
              <p className="mt-1 text-sm text-white/75">Premium, motion-led pages.</p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
