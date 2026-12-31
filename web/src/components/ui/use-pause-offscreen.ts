"use client";
import { useEffect, type RefObject } from "react";
/**
 * Marks an element `data-offscreen` while it is out of view, so the CSS in globals.css pauses the looping
 * animations inside it (animate-*, progress bars). Without this, every endless animation on the page keeps the
 * browser drawing a new frame 60 times a second, even when nobody can see it.
 * One shared IntersectionObserver for all elements; the attribute is set directly, so React never re-renders.
 */
let observer: IntersectionObserver | null = null;
function shared() {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) e.target.toggleAttribute("data-offscreen", !e.isIntersecting);
    },
    { rootMargin: "100px 0px" },
  );
  return observer;
}
export function usePauseOffscreen(ref: RefObject<Element | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = shared();
    io.observe(el);
    return () => {
      io.unobserve(el);
      el.removeAttribute("data-offscreen");
    };
  }, [ref]);
}
