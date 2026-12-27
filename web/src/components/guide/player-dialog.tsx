"use client";
import { X } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useId } from "react";
import { createPortal } from "react-dom";
import type { GuideStep } from "@/lib/guide/types";
import { Walkthrough } from "./walkthrough";

/** A demo over the whole page, so the screen and the play buttons are visible together on a phone. */
export function PlayerDialog({
  title,
  steps,
  start,
  whoLabel,
  onClose,
}: {
  title: string;
  steps: GuideStep[];
  start?: number;
  whoLabel?: (who: string) => string;
  onClose: () => void;
}) {
  const id = useId();
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", close);
      document.body.style.overflow = "";
    };
  }, [onClose]);
  return createPortal(
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-[70] overflow-y-auto bg-ink/60 backdrop-blur-sm" onClick={onClose}>
      <div className="grid min-h-full place-items-center p-2 sm:p-4">
        <m.div
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          className="w-full max-w-md rounded-[2rem] bg-paper p-4 sm:p-6"
        >
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 id={`${id}-title`} className="text-xl font-extrabold tracking-tight">
              {title}
            </h2>
            <button type="button" onClick={onClose} aria-label="Close" autoFocus className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-mist">
              <X className="size-5" />
            </button>
          </div>
          <Walkthrough steps={steps} start={start} whoLabel={whoLabel} chapters />
        </m.div>
      </div>
    </m.div>,
    document.body,
  );
}
