"use client";
import { m, type Variants } from "motion/react";
import { Fragment } from "react";
import { cn } from "@/lib/cn";

const word: Variants = {
  hidden: { y: "110%", opacity: 0.001 },
  shown: (i: number) => ({
    y: "0%",
    opacity: 1,
    transition: { duration: 0.8, delay: i * 0.055, ease: [0.22, 1, 0.36, 1] },
  }),
};

/**
 * A heading whose words slide up into place, line by line, when it scrolls into view (once).
 * Transform and opacity only (GPU, no layout work). Screen readers and search engines read one plain copy
 * of the text; under "reduce motion" the words simply appear (MotionConfig reducedMotion="user").
 * For headings below the fold: the hero heading stays static so it paints at once (LCP).
 */
export function TextReveal({
  lines,
  className,
  as: Tag = "h2",
}: {
  lines: string[];
  className?: string;
  as?: "h1" | "h2" | "h3" | "p";
}) {
  let n = 0;
  return (
    <Tag className={className}>
      <span className="sr-only">{lines.join(" ")}</span>
      <m.span aria-hidden="true" className="block" initial="hidden" whileInView="shown" viewport={{ once: true, margin: "-12% 0px" }}>
        {lines.map((line, li) => (
          // The clip box reaches past the line (padding, cancelled by negative margins) so dots, accents and
          // descenders (i, g, p) are never cut, whatever the line height.
          <span key={li} className={cn("block overflow-hidden", "-mt-[0.15em] pt-[0.15em] -mb-[0.25em] pb-[0.25em]")}>
            {line.split(" ").map((w, wi) => {
              const i = n++;
              // A normal space between the word boxes keeps line wrapping on narrow screens.
              return (
                <Fragment key={wi}>
                  {wi > 0 ? " " : null}
                  <m.span className="inline-block will-change-transform" variants={word} custom={i}>
                    {w}
                  </m.span>
                </Fragment>
              );
            })}
          </span>
        ))}
      </m.span>
    </Tag>
  );
}
