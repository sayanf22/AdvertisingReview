"use client";
import { useEffect, type RefObject } from "react";
/**
 * For a phone screen with `content-visibility: auto`: marks it `data-near` from 1.5 screen heights away, so the
 * browser draws its page well before it scrolls into view (CSS in phone-frame.tsx), and drops the mark again
 * when it moves that far away, so the browser can skip it again.
 * With content-visibility alone the browser draws a preview only half a screen ahead, all previews that arrive
 * together in the same frame: the four template previews on the home page made one 100-200 ms frame.
 * Here the marks go on one per frame, so that work is spread out. One shared observer, no React re-render.
 */
const queue: Element[] = [];
let ticking = false;
let observer: IntersectionObserver | null = null;
function next() {
  const el = queue.shift();
  el?.setAttribute("data-near", "");
  if (queue.length) requestAnimationFrame(next);
  else ticking = false;
}
function dequeue(el: Element) {
  const i = queue.indexOf(el);
  if (i >= 0) queue.splice(i, 1);
}
function shared() {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          if (!e.target.hasAttribute("data-near") && !queue.includes(e.target)) queue.push(e.target);
        } else {
          dequeue(e.target);
          e.target.removeAttribute("data-near");
        }
      }
      if (queue.length && !ticking) {
        ticking = true;
        requestAnimationFrame(next);
      }
    },
    { rootMargin: "150% 0px" },
  );
  return observer;
}
export function useRenderAhead(ref: RefObject<Element | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = shared();
    io.observe(el);
    return () => {
      io.unobserve(el);
      dequeue(el);
      el.removeAttribute("data-near");
    };
  }, [ref]);
}
