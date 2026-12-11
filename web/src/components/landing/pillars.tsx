import { Boxes, Palette, UserCheck } from "lucide-react";
import { Reveal } from "@/components/ui/reveal";

const pillars = [
  { icon: Palette, title: "Design", line: "Animated, customisable templates." },
  { icon: Boxes, title: "Generate", line: "Bulk dynamic QR codes." },
  { icon: UserCheck, title: "Control", line: "Owner-approved accounts." },
];

export function Pillars() {
  return (
    <section className="border-y border-line">
      <div className="wrap grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
        {pillars.map((p, i) => (
          <Reveal key={p.title} delay={i * 0.08} y={12}>
            <div className="flex items-center gap-4 py-6 md:justify-center md:py-9">
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-ink text-paper">
                <p.icon className="size-5" />
              </span>
              <span>
                <span className="block text-base font-bold">{p.title}</span>
                <span className="block text-sm text-slate">{p.line}</span>
              </span>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
