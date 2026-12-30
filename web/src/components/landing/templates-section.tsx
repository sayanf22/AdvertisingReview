import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { KindIcon } from "@/components/dashboard/kind-icon";
import { ProfileView } from "@/components/templates/profile-view";
import { Reveal } from "@/components/ui/reveal";
import { TextReveal } from "@/components/ui/text-reveal";
import { ScrollablePreview } from "./scrollable-preview";
import { sampleFor } from "@/lib/profiles";
import { pageKinds } from "@/lib/templates";

export function TemplatesSection() {
  return (
    <section id="templates" className="section-y scroll-mt-16 bg-mist">
      <div className="wrap">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <p className="eyebrow text-slate">Page types</p>
            <TextReveal lines={["One QR. Four uses."]} className="mt-4 text-4xl leading-[1.05] font-extrabold tracking-[-0.03em] md:text-5xl xl:text-6xl" />
            <p className="mt-4 text-base text-graphite md:text-lg">Four templates for each. Your colours.</p>
          </div>
          <Link href="/templates" className="group inline-flex items-center gap-2 text-[0.9375rem] font-semibold">
            Try the templates
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>

        <div className="no-scrollbar -mx-5 mt-12 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-4 sm:-mx-8 sm:px-8 lg:mx-0 lg:grid lg:grid-cols-4 lg:gap-5 lg:overflow-visible lg:px-0">
          {pageKinds.map((k, i) => {
            const profile = sampleFor(k.id);
            return (
              <Reveal key={k.id} delay={i * 0.08} className="w-[72%] shrink-0 snap-center sm:w-[45%] lg:w-auto">
                <div className="group">
                  <div className="rounded-[2rem] bg-paper p-5 transition-transform duration-500 group-hover:-translate-y-2 md:p-6">
                    <ScrollablePreview href="/templates" label={`${k.name}: open the templates`}>
                      <ProfileView profile={profile} />
                    </ScrollablePreview>
                  </div>
                  <div className="relative mt-5 flex items-center gap-3 px-1">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-ink text-paper">
                      <KindIcon kind={k.id} className="size-[1.1rem]" />
                    </span>
                    <div className="min-w-0">
                      <Link href="/templates" className="block text-lg font-bold after:absolute after:inset-0 after:z-10">
                        {k.name}
                      </Link>
                      <p className="truncate text-sm text-slate">{k.line}</p>
                    </div>
                  </div>
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
