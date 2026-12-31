"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { usePauseOffscreen } from "./use-pause-offscreen";
import { useRenderAhead } from "./use-render-ahead";

const DESIGN_WIDTH = 390;
export const SMALL_DESIGN_WIDTH = 260;

/**
 * Device frame that renders its content at a real phone width (390px)
 * and scales it to fit, so previews match what customers see.
 * Frame, bezel and notch are sized relative to the frame width.
 */
export function PhoneFrame({
  children,
  className,
  designWidth = DESIGN_WIDTH,
}: {
  children: React.ReactNode;
  className?: string;
  /** Width the content is laid out at before scaling. */
  designWidth?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  usePauseOffscreen(root);
  useRenderAhead(screen);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = screen.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The browser skips the page inside while the phone is off-screen (content-visibility below), so its first
  // layout would land on the frame where it scrolls into view (an 80-110 ms frame at 4x CPU when the four
  // template previews arrived together). Lay it out once while the main thread is idle instead (reading
  // scrollHeight forces it); the result is kept, and coming into view then only needs a paint.
  useEffect(() => {
    const el = content.current;
    if (!el || typeof requestIdleCallback === "undefined") return;
    // Only in a long idle period (nothing to draw for 40 ms or more), never between the frames of a scroll.
    // Gives up after 200 short idle periods (e.g. a page that draws every frame): the browser then lays the
    // page out when it scrolls into view, as it would without this.
    let id = 0;
    let tries = 0;
    const run = (deadline: IdleDeadline) => {
      if (deadline.timeRemaining() >= 40) void el.scrollHeight;
      else if (++tries < 200) id = requestIdleCallback(run);
    };
    id = requestIdleCallback(run);
    return () => cancelIdleCallback(id);
  }, []);

  // A hidden frame measures 0 wide: keep the fallback so the height never becomes NaN.
  const shown = box && box.w > 0 ? box : null;
  const scale = shown ? shown.w / designWidth : 0.7;

  return (
    <div ref={root} className={cn("@container mx-auto w-full", !className?.includes("max-w-") && "max-w-[18rem]", className)}>
      <div className="relative aspect-[9/19.2] w-full rounded-[15cqw] bg-ink p-[2.8cqw] shadow-[0_40px_80px_-30px_rgb(0_0_0/0.45)]">
        {/* content-visibility: the browser skips style, layout and paint of the page inside while the phone is far
            off-screen (the frame's size comes from its aspect ratio, so nothing moves); data-near (useRenderAhead)
            draws it from 1.5 screens away, one preview per frame. */}
        <div
          ref={screen}
          className="relative h-full w-full overflow-hidden rounded-[12.5cqw] bg-paper [content-visibility:auto] data-near:[content-visibility:visible]"
        >
          <span className="pointer-events-none absolute top-[3cqw] left-1/2 z-30 h-[7.5cqw] w-[30cqw] -translate-x-1/2 rounded-full bg-ink" />
          <div
            ref={content}
            className="no-scrollbar absolute top-0 left-0 overflow-x-hidden overflow-y-auto transition-opacity duration-300"
            style={{
              width: designWidth,
              height: shown ? shown.h / scale : "142%",
              transform: `scale(${scale})`,
              transformOrigin: "0 0",
              opacity: shown ? 1 : 0,
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
