"use client";
import { ArrowUp } from "lucide-react";
import { getLenis } from "./smooth-scroll";
/** Scrolls back to the top: smoothly through Lenis when it runs, natively otherwise. */
export function BackToTop() {
  return (
    <button
      type="button"
      onClick={() => {
        const lenis = getLenis();
        if (lenis) lenis.scrollTo(0, { duration: 1.2 });
        else window.scrollTo({ top: 0, behavior: "smooth" });
      }}
      className="group inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm font-semibold text-white transition-colors hover:border-white hover:bg-white hover:text-ink"
    >
      Back to top
      <ArrowUp className="size-4 transition-transform duration-300 group-hover:-translate-y-0.5" />
    </button>
  );
}
