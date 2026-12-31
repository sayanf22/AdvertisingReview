"use client";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { PhoneFrame } from "@/components/ui/phone-frame";
import { usePauseOffscreen } from "@/components/ui/use-pause-offscreen";

/**
 * A phone preview the visitor can scroll inside (wheel, trackpad or finger) to see the whole sample page.
 * Links inside the sample never fire; a tap anywhere on the phone opens `href` instead.
 * The page's smooth scrolling (Lenis, allowNestedScroll) lets the phone scroll natively; at its end the page goes on.
 */
export function ScrollablePreview({ children, href, label }: { children: React.ReactNode; href: string; label: string }) {
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  usePauseOffscreen(ref);
  return (
    <div
      ref={ref}
      data-preview
      className="relative cursor-pointer"
      role="link"
      tabIndex={0}
      aria-label={label}
      onScrollCapture={() => setScrolled(true)}
      onClickCapture={(e) => {
        e.preventDefault();
        e.stopPropagation();
        router.push(href);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") router.push(href);
      }}
    >
      <PhoneFrame className="max-w-[14rem]">
        <div inert>{children}</div>
      </PhoneFrame>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-3 left-1/2 z-40 inline-flex -translate-x-1/2 items-center gap-1 rounded-full whitespace-nowrap bg-ink/85 px-3 py-1.5 text-[0.7rem] font-semibold text-paper shadow-lg transition-opacity duration-500 ${scrolled ? "opacity-0" : "opacity-100"}`}
      >
        Scroll to see more
        {/* The bounce moves an HTML box, not the SVG: animations on SVG elements can't run on the compositor. */}
        <span className="inline-flex animate-bounce">
          <ChevronDown className="size-3.5" />
        </span>
      </span>
    </div>
  );
}
