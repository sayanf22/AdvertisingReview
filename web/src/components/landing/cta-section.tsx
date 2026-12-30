import { ArrowRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Qr } from "@/components/ui/qr";
import { Reveal } from "@/components/ui/reveal";
import { TextReveal } from "@/components/ui/text-reveal";

export function CtaSection({ qrValue }: { qrValue: string }) {
  return (
    <section className="pb-20 md:pb-28">
      <div className="wrap">
        <Reveal>
          <div className="dot-grid grid items-center gap-10 overflow-hidden rounded-[2rem] bg-mist p-8 md:grid-cols-[1.5fr_1fr] md:rounded-[3rem] md:p-14 xl:p-20">
            <div>
              <TextReveal lines={["Print once.", "Update anytime."]} className="text-4xl leading-[1.05] font-extrabold tracking-[-0.03em] md:text-5xl xl:text-6xl" />
              <p className="mt-5 max-w-md text-base leading-relaxed text-graphite md:text-lg">Got a card? Scan the QR on it to create your account. Already set up? Sign in.</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <ButtonLink href="/login" size="lg">
                  Sign in
                  <ArrowRight className="size-4 transition-transform group-hover/btn:translate-x-0.5" />
                </ButtonLink>
                <ButtonLink href="/templates" variant="secondary" size="lg">
                  View templates
                </ButtonLink>
              </div>
            </div>
            <div className="mx-auto w-full max-w-[15rem] rotate-3 rounded-[2rem] bg-paper p-5 shadow-[0_30px_60px_-30px_rgb(0_0_0/0.4)] transition-transform duration-500 hover:rotate-0">
              <Qr value={qrValue} className="w-full" />
              <div className="mt-4 flex items-center justify-between">
                <span className="text-sm font-bold">Scan me</span>
                <span className="text-xs font-semibold text-slate">Sample page</span>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
