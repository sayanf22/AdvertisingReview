"use client";

import { CarFront } from "lucide-react";
import { m } from "motion/react";
import type { Profile } from "@/lib/types";
import { Section, stagger } from "./parts";
import { AlertButtons, GaadiTitle, OwnerButtons, OwnerCard, Plate, PrivacyNote } from "./vehicle-parts";

const PRIVACY = "Alert bhejne par aapka number share nahi hota.";

/** Gadi Hatao, road-sign style: hazard stripe, big Hindi title, plate, owner details, alerts. */
export function VehicleSignTemplate({ profile }: { profile: Profile }) {
  const v = profile.vehicle;
  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="flex min-h-full flex-col">
      <div
        aria-hidden
        className="h-4 w-full"
        style={{ background: "repeating-linear-gradient(-45deg, var(--t-accent) 0 14px, var(--t-bg) 14px 28px)" }}
      />
      <div className="flex flex-1 flex-col px-5 pt-14 pb-10">
        <Section id="header" profile={profile} as="header" className="flex flex-col items-center text-center">
          <span className="grid size-16 place-items-center rounded-full bg-(--t-accent) text-(--t-on-accent)">
            <CarFront className="size-8" />
          </span>
          <GaadiTitle className="mt-5 [--t-h1:2.6rem]" />
          <p className="mt-2 text-[0.9375rem] font-semibold">{profile.tagline || "Gaadi block hai? Owner ko alert karo."}</p>
          <div className="mt-6">
            {v?.plate && <Plate plate={v.plate} big />}
          </div>
          {(v?.model || profile.category) && <p className="mt-2.5 text-sm font-medium text-(--t-muted)">{v?.model || profile.category}</p>}
          <OwnerCard profile={profile} className="mt-7 w-full" />
        </Section>

        <Section id="vehicle" profile={profile} className="mt-9">
          <AlertButtons profile={profile} />
        </Section>

        <Section id="links" profile={profile} className="mt-10">
          <OwnerButtons profile={profile} />
        </Section>

        <Section id="about" profile={profile} className="mt-6">
          <PrivacyNote text={profile.about || PRIVACY} />
        </Section>
      </div>
    </m.div>
  );
}

/** Gadi Hatao, number-plate style: plate as the hero, owner details, alerts as a list. */
export function VehiclePlateTemplate({ profile }: { profile: Profile }) {
  const v = profile.vehicle;
  return (
    <m.div variants={stagger} initial="hidden" animate="show" className="flex min-h-full flex-col px-4 pt-4 pb-10">
      <Section id="header" profile={profile} as="header">
        <div className="t-card-r flex flex-col items-center bg-(--t-accent) px-5 pt-16 pb-8 text-center text-(--t-on-accent)">
          <GaadiTitle className="[--t-h1:2.4rem]" />
          <p className="mt-2 text-[0.9375rem] font-medium opacity-85">{profile.tagline || "Gaadi block hai? Owner ko alert karo."}</p>
          <div className="mt-6">
            {v?.plate && <Plate plate={v.plate} big />}
          </div>
          {(v?.model || profile.category) && <p className="mt-3 inline-flex items-center gap-2 text-sm font-semibold opacity-85">
            <CarFront className="size-4" /> {v?.model || profile.category}
          </p>}
        </div>
        <OwnerCard profile={profile} className="mx-1 mt-4" />
      </Section>

      <div className="px-1">
        <Section id="vehicle" profile={profile} className="mt-6">
          <AlertButtons profile={profile} />
        </Section>
        <Section id="links" profile={profile} className="mt-10">
          <OwnerButtons profile={profile} />
        </Section>
        <Section id="about" profile={profile} className="mt-6">
          <PrivacyNote text={profile.about || PRIVACY} />
        </Section>
      </div>
    </m.div>
  );
}
