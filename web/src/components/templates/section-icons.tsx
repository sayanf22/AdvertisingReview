import { AlignLeft, BellRing, Images, MousePointerClick, PanelTop, Star, UtensilsCrossed, type LucideProps } from "lucide-react";
import type { SectionId } from "@/lib/types";

const icons: Record<SectionId, React.ComponentType<LucideProps>> = {
  header: PanelTop,
  about: AlignLeft,
  links: MousePointerClick,
  gallery: Images,
  menu: UtensilsCrossed,
  vehicle: BellRing,
  reviews: Star,
};

export function SectionIcon({ id, ...props }: { id: SectionId } & LucideProps) {
  const Icon = icons[id];
  return <Icon aria-hidden {...props} />;
}
