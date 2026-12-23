"use client";

import { MotionConfig } from "motion/react";
import { cn } from "@/lib/cn";
import { styleVars } from "@/lib/style";
import type { LayoutId, Profile, SectionId } from "@/lib/types";
import { CentredTemplate } from "./centred";
import { HeroGridTemplate } from "./hero-grid";
import { MenuCardsTemplate } from "./menu-cards";
import { MenuListTemplate } from "./menu-list";
import { EditContext, LiveContext } from "./parts";
import { ShowcaseTemplate } from "./showcase";
import { GlowTemplate } from "./glow";
import { VehiclePlateTemplate, VehicleSignTemplate } from "./vehicle";

const layouts: Record<LayoutId, React.ComponentType<{ profile: Profile }>> = {
  centred: CentredTemplate,
  "hero-grid": HeroGridTemplate,
  showcase: ShowcaseTemplate,
  glow: GlowTemplate,
  "menu-list": MenuListTemplate,
  "menu-cards": MenuCardsTemplate,
  "vehicle-sign": VehicleSignTemplate,
  "vehicle-plate": VehiclePlateTemplate,
};

/**
 * Renders a page with its layout and style. Pass `edit` to make sections tappable in the editor, and
 * `live` only on the published page (counted links, real alerts).
 */
export function ProfileView({
  profile,
  className,
  edit,
  live = false,
}: {
  profile: Profile;
  className?: string;
  edit?: { selected?: SectionId; select: (id: SectionId) => void };
  live?: boolean;
}) {
  const Layout = layouts[profile.template] ?? CentredTemplate;
  const animate = profile.style.animate;

  return (
    <MotionConfig reducedMotion={animate ? "user" : "always"}>
      <LiveContext.Provider value={live && !edit}>
      <EditContext.Provider value={edit ? { editing: true, ...edit } : { editing: false, select: () => {} }}>
        <div
          style={styleVars(profile.style)}
          data-btn={profile.style.buttonStyle}
          data-animate={animate ? "on" : "off"}
          data-align={profile.style.buttonAlign ?? "left"}
          data-icons={profile.style.showIcons === false ? "off" : "on"}
          className={cn("tpl relative min-h-full transition-colors duration-500", className)}
        >
          <Layout key={profile.template} profile={profile} />
        </div>
      </EditContext.Provider>
      </LiveContext.Provider>
    </MotionConfig>
  );
}
