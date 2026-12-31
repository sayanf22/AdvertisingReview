"use client";

import { ArrowRight, Check, Nfc } from "lucide-react";
import { m } from "motion/react";
import { useRef } from "react";
import { ProfileView } from "@/components/templates/profile-view";
import { ButtonLink } from "@/components/ui/button";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { Qr } from "@/components/ui/qr";
import { usePauseOffscreen } from "@/components/ui/use-pause-offscreen";
import type { Profile } from "@/lib/types";

const ease = [0.22, 1, 0.36, 1] as const;

const chips = ["Menu, personal, business, car", "Fully customisable", "QR + NFC"];

export function Hero({ profile, qrValue }: { profile: Profile; qrValue: string }) {
  const ref = useRef<HTMLElement>(null);
  usePauseOffscreen(ref);
  return (
    <section ref={ref} className="relative overflow-hidden">
      <div className="wrap grid items-center gap-12 pt-8 pb-16 md:pt-14 lg:grid-cols-[1.05fr_1fr] lg:gap-10 lg:pb-24">
        <div>
          <m.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease }}
            className="inline-flex items-center gap-2 rounded-full border border-line bg-paper px-3.5 py-1.5 text-xs font-semibold text-graphite"
          >
            <span className="size-1.5 animate-pulse-dot rounded-full bg-ink" />
            NFC & QR business profiles
          </m.p>

          {/* Visible from the first paint (it is the LCP element): only the slide animates, never the opacity. */}
          <m.h1
            initial={{ y: 24 }}
            animate={{ y: 0 }}
            transition={{ duration: 0.8, ease, delay: 0.08 }}
            className="mt-6 text-[2.6rem] leading-[1.02] font-extrabold tracking-[-0.035em] sm:text-6xl lg:text-[4.25rem] xl:text-[5rem]"
          >
            One QR.
            <br />
            <span className="text-slate">A living</span>
            <br />
            business page.
          </m.h1>

          <m.p
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease, delay: 0.18 }}
            className="mt-6 max-w-md text-base leading-relaxed text-graphite md:text-lg"
          >
            Animated profiles for every shopkeeper. Print once, update anytime.
          </m.p>

          <m.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease, delay: 0.26 }}
            className="mt-9 flex flex-col gap-3 sm:flex-row"
          >
            <ButtonLink href="#how" size="lg">
              How it works
              <ArrowRight className="size-4 transition-transform group-hover/btn:translate-x-0.5" />
            </ButtonLink>
            <ButtonLink href="/templates" variant="secondary" size="lg">
              See templates
            </ButtonLink>
          </m.div>

          <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-3">
            {chips.map((c) => (
              <li key={c} className="flex items-center gap-2 text-sm font-medium text-graphite">
                <span className="grid size-5 place-items-center rounded-full bg-ink text-paper">
                  <Check className="size-3" strokeWidth={3} />
                </span>
                {c}
              </li>
            ))}
          </ul>
        </div>

        {/* Visual: phone in the middle, QR and tap cards fixed beside it */}
        <m.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.9, ease, delay: 0.15 }}
          className="dot-grid rounded-[2.5rem] bg-mist p-6 sm:p-8"
        >
          <div className="flex items-stretch justify-center gap-4 sm:gap-6">
            <div className="hidden flex-col justify-end sm:flex">
              <QrCard value={qrValue} />
            </div>
            <PhoneFrame className="max-w-[15rem] shrink-0 sm:max-w-[16rem]">
              <ProfileView profile={profile} />
            </PhoneFrame>
            <div className="hidden flex-col justify-start sm:flex">
              <TapCard />
            </div>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:hidden">
            <QrCard value={qrValue} />
            <TapCard />
          </div>
        </m.div>
      </div>
    </section>
  );
}

function QrCard({ value }: { value: string }) {
  return (
    <div className="flex w-full flex-col items-center rounded-3xl border border-line bg-paper p-3.5 sm:w-32">
      <Qr value={value} className="w-full max-w-28" />
      <p className="mt-2.5 text-xs font-semibold">Scan</p>
    </div>
  );
}

function TapCard() {
  return (
    <div className="flex w-full flex-col items-center justify-center rounded-3xl border border-line bg-paper p-3.5 sm:w-32 sm:py-6">
      <span className="relative grid size-14 place-items-center rounded-full bg-ink text-paper">
        <span className="absolute inset-0 animate-ripple rounded-full border border-ink" />
        <Nfc className="size-6" />
      </span>
      <p className="mt-3 text-xs font-semibold">Tap NFC</p>
    </div>
  );
}
