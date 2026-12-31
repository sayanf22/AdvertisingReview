"use client";
import "lenis/dist/lenis.css";
import type Lenis from "lenis";
import { useEffect } from "react";
/** The running Lenis instance, or null (touch screens, reduce motion, not loaded yet). */
let current: Lenis | null = null;
export function getLenis() {
  return current;
}
/** A mouse or trackpad: the only input Lenis smooths. */
const WHEEL_DEVICE = "(hover: hover) and (pointer: fine)";
/**
 * Smooth wheel and trackpad scrolling on the public website (Lenis).
 * - Only with a mouse or trackpad. Touch screens keep the phone's own scrolling, and Lenis isn't even loaded there:
 *   with syncTouch off it does nothing on a phone, yet its non-passive touch and wheel listeners and its scroll
 *   handler were the top script while touch-scrolling (smooth-mobile measurement).
 * - Nested scrollers (phone previews, card rows) scroll natively (allowNestedScroll).
 * - "Reduce motion" turns smoothing off (respectReducedMotion, the default).
 * - Only on the website: the dashboard, editor and owner console keep native scrolling.
 */
export function SmoothScroll({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const mq = window.matchMedia(WHEEL_DEVICE);
    let cancelled = false;
    const stop = () => {
      current?.destroy();
      current = null;
    };
    const start = async () => {
      if (current || !mq.matches) return;
      const { default: LenisClass } = await import("lenis");
      if (cancelled || current || !mq.matches) return;
      current = new LenisClass({
        lerp: 0.12,
        wheelMultiplier: 1,
        smoothWheel: true,
        syncTouch: false,
        allowNestedScroll: true,
        anchors: { offset: -72 },
        stopInertiaOnNavigate: true,
        autoRaf: true,
      });
    };
    const onChange = () => (mq.matches ? void start() : stop());
    void start();
    mq.addEventListener("change", onChange);
    return () => {
      cancelled = true;
      mq.removeEventListener("change", onChange);
      stop();
    };
  }, []);
  return children;
}
