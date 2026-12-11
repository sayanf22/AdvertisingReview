import { CarFront, Store, UserRound, UtensilsCrossed, type LucideProps } from "lucide-react";
import type { ProfileKind } from "@/lib/types";

const icons: Record<ProfileKind, React.ComponentType<LucideProps>> = {
  menu: UtensilsCrossed,
  personal: UserRound,
  business: Store,
  vehicle: CarFront,
};

export function KindIcon({ kind, ...props }: { kind: ProfileKind } & LucideProps) {
  const Icon = icons[kind];
  return <Icon aria-hidden {...props} />;
}
