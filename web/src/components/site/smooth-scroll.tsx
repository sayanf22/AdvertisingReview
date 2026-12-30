"use client";
import "lenis/dist/lenis.css";
import { ReactLenis } from "lenis/react";

/**
 * Smooth wheel and trackpad scrolling on the public website (Lenis).
 * - Touch screens keep the phone's own scrolling (syncTouch off): it is already smooth and never feels laggy.
 * - Nested scrollers (phone previews, card rows) scroll natively (allowNestedScroll).
 * - "Reduce motion" turns smoothing off (respectReducedMotion, the default).
 * - Only on the website: the dashboard, editor and owner console keep native scrolling.
 */
export function SmoothScroll({ children }: { children: React.ReactNode }) {
  return (
    <ReactLenis
      root
      options={{
        lerp: 0.12,
        wheelMultiplier: 1,
        smoothWheel: true,
        syncTouch: false,
        allowNestedScroll: true,
        anchors: { offset: -72 },
        stopInertiaOnNavigate: true,
        autoRaf: true,
      }}
    >
      {children}
    </ReactLenis>
  );
}
