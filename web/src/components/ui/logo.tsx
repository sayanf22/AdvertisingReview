import Link from "next/link";
import { brand } from "@/lib/brand";
import { cn } from "@/lib/cn";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-8 shrink-0", className)}>
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <g fill="var(--logo-fg, #fff)">
        <rect x="7" y="7" width="7" height="7" rx="2" />
        <rect x="18" y="7" width="7" height="7" rx="2" />
        <rect x="7" y="18" width="7" height="7" rx="2" />
        <rect x="18" y="18" width="3" height="3" rx="1" />
        <rect x="22" y="22" width="3" height="3" rx="1" />
        <rect x="18" y="22" width="3" height="3" rx="1" opacity="0.55" />
      </g>
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("text-[1.0625rem] leading-none font-bold tracking-tight whitespace-nowrap", className)}>
      AdvertisingReview
    </span>
  );
}

export function Logo({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("inline-flex min-w-0 items-center gap-2.5", className)} aria-label={`${brand.name} home`}>
      <LogoMark />
      <Wordmark />
    </Link>
  );
}
