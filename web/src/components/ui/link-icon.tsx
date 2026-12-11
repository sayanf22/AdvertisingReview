import {
  Globe,
  Link as LinkGlyph,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Star,
  type LucideProps,
} from "lucide-react";
import type { LinkKind } from "@/lib/types";

function Instagram(props: LucideProps) {
  const { size = 24, strokeWidth = 2, className, ...rest } = props;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
      {...(rest as React.SVGProps<SVGSVGElement>)}
    >
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
    </svg>
  );
}

const map: Record<LinkKind, React.ComponentType<LucideProps>> = {
  whatsapp: MessageCircle,
  instagram: Instagram,
  website: Globe,
  maps: MapPin,
  phone: Phone,
  email: Mail,
  reviews: Star,
  link: LinkGlyph,
};

export const linkKindLabel: Record<LinkKind, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  website: "Website",
  maps: "Google Maps",
  phone: "Phone",
  email: "Email",
  reviews: "Reviews",
  link: "Other link",
};

export function LinkIcon({ kind, ...props }: { kind: LinkKind } & LucideProps) {
  const Icon = map[kind] ?? LinkGlyph;
  return <Icon aria-hidden {...props} />;
}
